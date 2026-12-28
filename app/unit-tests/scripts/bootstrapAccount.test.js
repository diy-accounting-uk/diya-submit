// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/bootstrapAccount.test.js
// scripts/aws-accounts/bootstrap-account.sh against an aws command that answers from files and records its writes.

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const SCRIPT = "scripts/aws-accounts/bootstrap-account.sh";
const REPOSITORIES = "infra/main/resources/trusted-repositories.json";
const ONE_WITH_NO_ID = { repositories: [{ owner: "diy-accounting-uk", ownerId: 283419752, name: "diya-submit" }] };
const HOST = "token.actions.githubusercontent.com";
const ACCOUNT = "123456789012";
const PROVIDER = `arn:aws:iam::${ACCOUNT}:oidc-provider/${HOST}`;
const OLD = "repo:diy-accounting-uk/diya-submit";
const NEW = "repo:diy-accounting-uk/submit";
const NEW_WITH_IDS = "repo:diy-accounting-uk@283419752/submit@1234567890";

// Answers the reads from $FAKE_AWS, and writes the name and the policy document of each write there.
const FAKE_AWS = `#!/usr/bin/env bash
set -euo pipefail
command="$1 $2"
role=""; document=""; description=""
while [ $# -gt 0 ]; do
  case "$1" in
    --role-name) role="$2" ;;
    --assume-role-policy-document | --policy-document) document="$2" ;;
    --description) description="$2" ;;
    --query) query="$2" ;;
  esac
  shift
done
case "$command" in
  "sts get-caller-identity") echo ${ACCOUNT} ;;
  "cloudformation describe-stacks") echo CREATE_COMPLETE ;;
  "iam get-open-id-connect-provider") echo ${HOST} ;;
  "iam get-role")
    [ -f "$FAKE_AWS/$role.json" ] || exit 254
    case "$query" in
      *AssumeRolePolicyDocument) cat "$FAKE_AWS/$role.json" ;;
      *) echo "arn:aws:iam::${ACCOUNT}:role/$role" ;;
    esac ;;
  *)
    echo "$command $role" >> "$FAKE_AWS/writes"
    if [ "$command" = "iam create-role" ] || [ "$command" = "iam update-assume-role-policy" ]; then
      printf '%s' "$document" > "$FAKE_AWS/$role.json"
      printf '%s' "$description" > "$FAKE_AWS/$role.description"
    fi
    echo "arn:aws:iam::${ACCOUNT}:role/$role" ;;
esac
`;

const trust = (subjects) => ({
  Version: "2012-10-17",
  Statement: [
    {
      Effect: "Allow",
      Principal: { Federated: PROVIDER },
      Action: "sts:AssumeRoleWithWebIdentity",
      Condition: { StringEquals: { [`${HOST}:aud`]: "sts.amazonaws.com" }, StringLike: { [`${HOST}:sub`]: subjects } },
    },
  ],
});

let root;
let state;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "bootstrap-account-"));
  state = join(root, "state");
  mkdirSync(state);
  mkdirSync(join(root, "bin"));
  for (const [name, text] of [
    ["aws", FAKE_AWS],
    ["sleep", "#!/bin/sh\n"],
    ["npx", "#!/bin/sh\nexit 1\n"],
  ]) {
    writeFileSync(join(root, "bin", name), text);
    chmodSync(join(root, "bin", name), 0o755);
  }
  cpSync(SCRIPT, join(root, SCRIPT));
  mkdirSync(join(root, dirname(REPOSITORIES)), { recursive: true });
  writeFileSync(join(root, REPOSITORIES), JSON.stringify(ONE_WITH_NO_ID));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function listNewRepository() {
  const added = { owner: "diy-accounting-uk", ownerId: 283419752, name: "submit", id: 1234567890 };
  writeFileSync(join(root, REPOSITORIES), JSON.stringify({ repositories: [...ONE_WITH_NO_ID.repositories, added] }));
}

const roleFile = (account) => join(state, `${account}-github-actions-role.json`);
const heldTrust = (account) => JSON.parse(readFileSync(roleFile(account), "utf8"));
const holdRoles = (account, policy) => {
  writeFileSync(roleFile(account), JSON.stringify(policy));
  writeFileSync(join(state, `${account}-deployment-role.json`), "{}");
};
const writes = () => (existsSync(join(state, "writes")) ? readFileSync(join(state, "writes"), "utf8").trim().split("\n") : []);

function bootstrap(account, ...options) {
  const { status, stdout, stderr } = spawnSync(
    "bash",
    [join(root, SCRIPT), "--account-id", ACCOUNT, "--account-name", account, "--profile", "p", ...options],
    { encoding: "utf8", env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, FAKE_AWS: state } },
  );
  return { status, stdout, stderr };
}

describe("bootstrap-account.sh, a role that it creates", () => {
  test.each([
    ["submit-ci", "*"],
    ["gateway", "*"],
    ["submit-prod", "environment:prod"],
    ["submit-lake", "environment:prod"],
  ])("%s trusts the repository with no id by its names alone, for %s", (account, context) => {
    expect(bootstrap(account).status).toBe(0);
    expect(heldTrust(account)).toEqual(trust(`${OLD}:${context}`));
    expect(readFileSync(join(state, `${account}-github-actions-role.description`), "utf8")).toBe(
      `GitHub Actions OIDC role for diy-accounting-uk/diya-submit - assumes ${account}-deployment-role`,
    );
  });

  test("a repository with an id is trusted by both of its subjects", () => {
    listNewRepository();
    expect(bootstrap("submit-prod").status).toBe(0);
    expect(heldTrust("submit-prod")).toEqual(
      trust([`${OLD}:environment:prod`, `${NEW}:environment:prod`, `${NEW_WITH_IDS}:environment:prod`]),
    );
  });
});

describe("bootstrap-account.sh, a role that exists", () => {
  test("keeps a trust that holds every subject, and writes nothing", () => {
    holdRoles("submit-ci", trust(`${OLD}:*`));
    const { status, stdout } = bootstrap("submit-ci");
    expect(status).toBe(0);
    expect(stdout).toContain("Trust holds every subject");
    expect(writes()).toEqual([]);
  });

  test("gains the subjects it lacks, and the rest of its policy stays", () => {
    listNewRepository();
    const policy = trust(`${OLD}:environment:prod`);
    policy.Statement.unshift({ Sid: "Other", Effect: "Allow", Principal: { AWS: "arn:aws:iam::1:root" }, Action: "sts:AssumeRole" });
    holdRoles("submit-prod", policy);
    expect(bootstrap("submit-prod").status).toBe(0);
    const expected = structuredClone(policy);
    expected.Statement[1].Condition.StringLike[`${HOST}:sub`] = [
      `${OLD}:environment:prod`,
      `${NEW}:environment:prod`,
      `${NEW_WITH_IDS}:environment:prod`,
    ];
    expect(heldTrust("submit-prod")).toEqual(expected);
    expect(writes()).toEqual(["iam update-assume-role-policy submit-prod-github-actions-role"]);

    expect(bootstrap("submit-prod").stdout).toContain("Trust holds every subject");
    expect(writes()).toHaveLength(1);
  });

  test("a dry run prints the difference and writes nothing", () => {
    listNewRepository();
    holdRoles("submit-prod", trust(`${OLD}:environment:prod`));
    const { status, stdout } = bootstrap("submit-prod", "--dry-run");
    expect(status).toBe(0);
    expect(stdout).toMatch(new RegExp(`^\\+ +"${NEW_WITH_IDS}:environment:prod"`, "m"));
    expect(stdout).toContain("nothing was written");
    expect(writes()).toEqual([]);
    expect(heldTrust("submit-prod")).toEqual(trust(`${OLD}:environment:prod`));
  });

  test("a trust with no statement for GitHub stops the script and is not changed", () => {
    holdRoles("submit-ci", { Version: "2012-10-17", Statement: [] });
    const { status, stderr } = bootstrap("submit-ci");
    expect(status).not.toBe(0);
    expect(stderr).toContain("0 statements for the GitHub OIDC provider");
    expect(writes()).toEqual([]);
  });
});

describe("bootstrap-account.sh, its options", () => {
  test("a dry run for an account with no roles prints the trust and writes nothing", () => {
    const { status, stdout } = bootstrap("submit-ci", "--dry-run");
    expect(status).toBe(0);
    expect(stdout).toContain(`"${OLD}:*"`);
    expect(writes()).toEqual([]);
  });

  test("--github-repo with its id trusts that repository alone, by both subjects", () => {
    expect(bootstrap("gateway", "--github-repo", "diy-accounting-uk/www", "--github-repo-id", "77").status).toBe(0);
    expect(heldTrust("gateway")).toEqual(trust(["repo:diy-accounting-uk/www:*", "repo:diy-accounting-uk@283419752/www@77:*"]));
  });

  test.each([
    [["--github-repo-id", "77"], "needs --github-repo"],
    [["--github-repo", "diy-accounting-uk/*"], "must be owner/name"],
    [["--github-repo", "diy-accounting-uk/www", "--github-repo-id", "x"], "must be a number"],
    [["--github-repo", "someone/www", "--github-repo-id", "77"], "no id for the owner someone"],
  ])("refuses %j", (options, words) => {
    const { status, stdout, stderr } = bootstrap("gateway", ...options);
    expect(status).not.toBe(0);
    expect(stdout + stderr).toContain(words);
    expect(writes()).toEqual([]);
  });
});
