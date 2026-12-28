// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/putSecretWithRotationTag.test.js
// The steps of deploy-env-secrets.yml that write one environment's secrets, run as the workflow runs them against an aws
// command that keeps its secrets in files.

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "js-yaml";

const WORKFLOW = load(readFileSync(".github/workflows/deploy-env-secrets.yml", "utf8"));
const STEPS = WORKFLOW.jobs["create-secrets"].steps;

const ONE_ENVIRONMENT = [
  ["AGENT_APP_PRIVATE_KEY", "prod", "prod/submit/github/agent_app_private_key"],
  ["HMRC_CT_ETS_PASSWORD", "ci", "ci/submit/hmrc/ct_ets_password"],
  ["HMRC_CT_ETS_SENDER_ID", "ci", "ci/submit/hmrc/ct_ets_sender_id"],
  ["HMRC_CT_ETS_UTR", "ci", "ci/submit/hmrc/ct_ets_utr"],
  ["TEST_COMPANIES_HOUSE_PASSWORD", "ci", "ci/submit/companies-house/test_password"],
  ["TEST_COMPANIES_HOUSE_TOTP_SECRET", "ci", "ci/submit/companies-house/test_totp_secret"],
  ["TEST_COMPANIES_HOUSE_CONFIRMATION_STATEMENT_AUTH_CODE", "ci", "ci/submit/companies-house/test_confirmation_auth_code"],
];

// The CLI ends its text output with a line end of its own.
const FAKE_AWS = `#!/usr/bin/env bash
set -euo pipefail
command="$2"; name=""; value=""
while [ $# -gt 0 ]; do
  case "$1" in
    --secret-id | --name) name="$2" ;;
    --secret-string) value="$2" ;;
  esac
  shift
done
file="$FAKE_AWS/\${name//\\//_}"
echo "$command" >> "$FAKE_AWS/calls"
case "$command" in
  describe-secret) [ -f "$file" ] || exit 254 ;;
  get-secret-value) cat "$file"; echo ;;
  create-secret | update-secret) printf '%s' "$value" > "$file" ;;
esac
`;

let root;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "put-secret-"));
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin", "aws"), FAKE_AWS);
  chmodSync(join(root, "bin", "aws"), 0o755);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const stepOf = (githubSecret) => STEPS.find((step) => step.env?.SECRET_VALUE === `\${{ secrets.${githubSecret} }}`);

function runStep(githubSecret, environment, value) {
  const script = stepOf(githubSecret).run.replaceAll("${{ inputs.environment-name }}", environment);
  const { status, stdout, stderr } = spawnSync("bash", ["-e", "-c", script], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, FAKE_AWS: root, AWS_REGION: "eu-west-2", SECRET_VALUE: value },
  });
  return { status, output: stdout + stderr };
}

const stored = (name) => readFileSync(join(root, name.replaceAll("/", "_")), "utf8");
const calls = () => (existsSync(join(root, "calls")) ? readFileSync(join(root, "calls"), "utf8").trim().split("\n") : []);

describe("a secret that one environment writes", () => {
  test.each(ONE_ENVIRONMENT)("%s goes on %s alone to %s, and its value is not printed", (githubSecret, environment, name) => {
    expect(stepOf(githubSecret).if).toBe(`inputs.environment-name == '${environment}'`);
    const { status, output } = runStep(githubSecret, environment, 'a value $with `marks` "and" spaces');
    expect(status).toBe(0);
    expect(stored(name)).toBe('a value $with `marks` "and" spaces');
    expect(output).not.toContain("a value");
  });

  test.each(ONE_ENVIRONMENT)("%s fails its step when it is empty, and nothing is written", (githubSecret, environment, name) => {
    const { status, output } = runStep(githubSecret, environment, "");
    expect(status).toBe(1);
    expect(output).toContain(`::error::No value for ${name}`);
    expect(calls()).toEqual([]);
  });
});

describe("a private key of several lines", () => {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs1", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const write = (value) => runStep("AGENT_APP_PRIVATE_KEY", "prod", value);

  test("keeps each line end, and the same key again writes nothing", () => {
    expect(privateKey.split("\n").length).toBeGreaterThan(20);
    expect(privateKey.endsWith("\n")).toBe(true);
    expect(write(privateKey).status).toBe(0);
    expect(stored("prod/submit/github/agent_app_private_key")).toBe(privateKey);
    expect(calls()).toEqual(["describe-secret", "create-secret", "tag-resource"]);

    const again = write(privateKey);
    expect(again.output).toContain("value unchanged");
    expect(again.output).not.toContain("PRIVATE KEY");
    expect(calls().slice(3)).toEqual(["describe-secret", "get-secret-value"]);
  });

  test("is written again when only its last line end differs", () => {
    write(privateKey.trimEnd());
    write(privateKey);
    expect(stored("prod/submit/github/agent_app_private_key")).toBe(privateKey);
  });
});
