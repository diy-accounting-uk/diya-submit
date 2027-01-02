// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/closedPackageWiring.test.js
//
// Which jobs and builds get the closed package, and that no public place gets it.

import { describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "js-yaml";

const read = (path) => readFileSync(path, "utf8");
const READ_ROLE = "arn:aws:iam::367191799875:role/submit-ci-closed-package-read-role";
const jobs = readdirSync(".github/workflows")
  .filter((file) => file.endsWith(".yml"))
  .flatMap((file) => {
    const workflow = load(read(`.github/workflows/${file}`));
    return Object.entries(workflow.jobs).map(([id, job]) => ({
      name: `${file}:${id}`,
      job,
      permissions: job.permissions ?? workflow.permissions,
    }));
  });
const stepsOf = ({ job }) => job.steps ?? [];
const usesReadRole = (entry) =>
  stepsOf(entry).some(({ with: inputs }) => inputs?.["closed-package"] === "read-role" || inputs?.["role-to-assume"] === READ_ROLE);
const usesOwnRole = (entry) =>
  stepsOf(entry).some((step) => step.uses === "./.github/actions/closed-install" && !step.with?.["role-to-assume"]);
const buildsImage = (entry) => stepsOf(entry).some(({ env }) => env?.DIYA_FRAUD_PREVENTION_HEADERS === "true");
const names = (filter) =>
  jobs
    .filter(filter)
    .map(({ name }) => name)
    .sort();

describe("the jobs that run Submit's code", () => {
  test("with no AWS role take the role that reads the store", () => {
    expect(names(usesReadRole)).toEqual([
      "deploy.yml:npm-unit-test-coverage",
      "prod-proof.yml:proof",
      "publish.yml:test-npm",
      "test-behaviour.yml:behaviour-test-simulator",
      "test-unit.yml:npm-browser-test-shard",
      "test-unit.yml:npm-mcp-test",
      "test-unit.yml:npm-system-test",
      "test-unit.yml:npm-test-web-unit",
      "test-unit.yml:npm-unit-test",
      "test.yml:npm-test",
    ]);
  });

  test("with a deploy role use it", () => {
    expect(names(usesOwnRole)).toEqual([
      "hmrc-ets-ct600-page.yml:file-through-the-page",
      "probe-test.yml:behaviour-test",
      "test-behaviour.yml:behaviour-test-proxy-submit-vat",
      "video-capture.yml:capture",
      "video-capture.yml:capture-docker",
    ]);
  });

  test("that take the read role may ask for a token, and name no GitHub environment, which changes its subject", () => {
    for (const { name, job, permissions } of jobs.filter(usesReadRole)) {
      expect(permissions?.["id-token"], name).toBe("write");
      expect(job.environment, name).toBeUndefined();
    }
  });

  test("with a deploy role assume it before they install", () => {
    for (const entry of jobs.filter(usesOwnRole)) {
      const steps = stepsOf(entry);
      const install = steps.findIndex((step) => step.uses === "./.github/actions/closed-install");
      const role = steps.findIndex((step) => /aws-role$|configure-aws-credentials/.test(step.uses ?? "") && !step.if);
      expect(role, entry.name).toBeGreaterThanOrEqual(0);
      expect(role, entry.name).toBeLessThan(install);
    }
  });
});

describe("closed-install", () => {
  const action = load(read(".github/actions/closed-install/action.yml"));

  function access(env) {
    const directory = mkdtempSync(join(tmpdir(), "closed-access-"));
    try {
      const files = { GITHUB_OUTPUT: join(directory, "output"), GITHUB_ENV: join(directory, "env") };
      const { status } = spawnSync("bash", ["-e", "-c", action.runs.steps[0].run], { env: { PATH: process.env.PATH, ...files, ...env } });
      expect(status).toBe(0);
      return [read(files.GITHUB_OUTPUT).trim(), read(files.GITHUB_ENV).trim()];
    } finally {
      rmSync(directory, { recursive: true });
    }
  }

  const OURS = "diy-accounting-uk/diya-submit";

  test("turns the headers on for this repository, and off for a fork and its pull requests", () => {
    expect(access({ GITHUB_REPOSITORY: OURS, HEAD_REPOSITORY: OURS })).toEqual(["allowed=true", "DIYA_FRAUD_PREVENTION_HEADERS=true"]);
    const off = ["allowed=false", "DIYA_FRAUD_PREVENTION_HEADERS=false"];
    expect(access({ GITHUB_REPOSITORY: OURS, HEAD_REPOSITORY: "someone/diya-submit" })).toEqual(off);
    expect(access({ GITHUB_REPOSITORY: "someone/diya-submit", HEAD_REPOSITORY: "someone/diya-submit" })).toEqual(off);
  });

  test("tries the install after a rename of this repository, so that a missing trust is seen", () => {
    const renamed = "diy-accounting-uk/diya-submit-renamed";
    expect(access({ GITHUB_REPOSITORY: renamed, HEAD_REPOSITORY: renamed })[0]).toBe("allowed=true");
  });

  test("gives the read role's credentials to the install alone", () => {
    const role = action.runs.steps.find(({ id }) => id === "role");
    expect(role.with["output-env-credentials"]).toBe(false);
  });
});

describe("the image", () => {
  const dockerfile = read("Dockerfile");

  test("is built with the package by the jobs that send it to ECR", () => {
    expect(names(buildsImage)).toEqual([
      "deploy-build.yml:push-images",
      "deploy-build.yml:push-images-us-east-1",
      "deploy-env-image-stack.yml:image-stack",
    ]);
  });

  test("never goes with the package to the cache of Actions or to an artifact", () => {
    for (const { name, job } of jobs) {
      for (const { run = "", env, uses = "", with: inputs } of job.steps ?? []) {
        if (run.includes("--cache-to")) expect(env?.DIYA_FRAUD_PREVENTION_HEADERS, name).toBeUndefined();
        if (uses.startsWith("actions/upload-artifact@")) expect(String(inputs.path), name).not.toMatch(/image\.tar|node_modules/);
      }
    }
  });

  test("takes the token as a secret of one command, and the last copy is the package", () => {
    expect(dockerfile).toMatch(/RUN --mount=type=secret,id=closed-package-npmrc/);
    expect(dockerfile).not.toMatch(/(ARG|ENV) .*(TOKEN|NPMRC)/i);
    expect(dockerfile.match(/^COPY .*$/gm).at(-1)).toBe(
      "COPY --from=closed-package /closed/node_modules/@diya-private ./node_modules/@diya-private",
    );
  });
});

describe("scripts/docker-build.sh", () => {
  /** Runs the script with a made-up docker and node, and answers docker's arguments and the secret that it could read. */
  function build(env) {
    const bin = mkdtempSync(join(tmpdir(), "docker-build-"));
    try {
      writeFileSync(join(bin, "node"), '#!/bin/sh\necho made-up-token > "$3"\n');
      writeFileSync(
        join(bin, "docker"),
        '#!/bin/bash\nprintf "%s\\n" "$@"\nfor a in "$@"; do case "$a" in *src=*) f="${a#*src=}"; echo "secret=$(cat "$f")"; echo "$f" > "$0.path";; esac; done\n',
      );
      for (const name of ["node", "docker"]) chmodSync(join(bin, name), 0o755);
      const { status, stdout } = spawnSync("scripts/docker-build.sh", ["--load", "-t", "x"], {
        encoding: "utf8",
        env: { PATH: `${bin}:${process.env.PATH}`, ...env },
      });
      expect(status).toBe(0);
      const left =
        env.DIYA_FRAUD_PREVENTION_HEADERS === "true" && spawnSync("test", ["-e", read(join(bin, "docker.path")).trim()]).status === 0;
      return { lines: stdout.trim().split("\n"), left };
    } finally {
      rmSync(bin, { recursive: true });
    }
  }

  test("with the switch gives the token as a secret, and removes it", () => {
    const { lines, left } = build({ DIYA_FRAUD_PREVENTION_HEADERS: "true" });
    expect(lines).toContain("DIYA_FRAUD_PREVENTION_HEADERS=true");
    expect(lines).toContain("secret=made-up-token");
    expect(lines.filter((line) => line.includes("made-up-token"))).toHaveLength(1);
    expect(left).toBe(false);
  });

  test("without it asks for no token", () => {
    const { lines } = build({});
    expect(lines).toContain("DIYA_FRAUD_PREVENTION_HEADERS=false");
    expect(lines).not.toContain("--secret");
  });
});

test.each([
  ["ci", "true"],
  ["prod", "true"],
  ["proxy", "true"],
  ["proxyRunning", "true"],
  ["simulator", "false"],
])(".env.%s holds the switch as %s", (name, value) => {
  expect(read(`.env.${name}`).match(/^DIYA_FRAUD_PREVENTION_HEADERS=.*$/gm)).toEqual([`DIYA_FRAUD_PREVENTION_HEADERS=${value}`]);
});

test("package.json does not name the closed package, so npm ci of a public clone needs no access", () => {
  const { name } = JSON.parse(read("closed-package.json"));
  expect(read("package.json")).not.toContain(name);
  expect(read("package-lock.json")).not.toContain(name);
});
