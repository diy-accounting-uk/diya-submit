// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/actionlintInstallStep.test.js -- the workflow syntax job installs one pinned release of actionlint.
// The step's own script runs here under bash, with a stub curl on the PATH that serves a made-up release.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { load } from "js-yaml";

const job = load(readFileSync(".github/workflows/test.yml", "utf8")).jobs["lint-workflows"];
const stepNamed = (name) => job.steps.find((step) => step.name === name);
const install = stepNamed("Install actionlint");
const restore = stepNamed("Restore the actionlint release");

let dir;
let release;
let calls;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "actionlint-step-"));
  for (const name of ["bin", "work", "temp", "made"]) mkdirSync(join(dir, name));
  writeFileSync(join(dir, "made", "actionlint"), "the made-up tool");
  release = join(dir, "made.tar.gz");
  expect(spawnSync("tar", ["-czf", release, "-C", join(dir, "made"), "actionlint"]).status).toBe(0);
  calls = join(dir, "curl-calls");
  const stub = `#!/bin/bash
echo "$@" >> "${calls}"
while [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then mkdir -p "$(dirname "$2")"; cp "${release}" "$2"; fi; shift; done
`;
  writeFileSync(join(dir, "bin", "curl"), stub);
  chmodSync(join(dir, "bin", "curl"), 0o755);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

const hashOf = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

function runStep(sha256) {
  return spawnSync("bash", ["-e", "-c", install.run], {
    cwd: join(dir, "work"),
    env: {
      PATH: `${join(dir, "bin")}:${process.env.PATH}`,
      RUNNER_TEMP: join(dir, "temp"),
      ACTIONLINT_VERSION: job.env.ACTIONLINT_VERSION,
      ACTIONLINT_LINUX_AMD64_SHA256: sha256,
    },
    encoding: "utf8",
  });
}

const installed = () => existsSync(join(dir, "work", "actionlint"));

describe("the workflow syntax job's actionlint", () => {
  it("names one version and its hash, and the cache is keyed by that hash", () => {
    expect(job.env.ACTIONLINT_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(job.env.ACTIONLINT_LINUX_AMD64_SHA256).toMatch(/^[0-9a-f]{64}$/);
    expect(restore.uses).toMatch(/^actions\/cache@[0-9a-f]{40}$/);
    expect(restore.with.key).toContain("env.ACTIONLINT_LINUX_AMD64_SHA256");
    expect(job.steps.indexOf(restore)).toBeLessThan(job.steps.indexOf(install));
  });

  it("downloads the pinned release when the cache has none", () => {
    expect(runStep(hashOf(release)).status).toBe(0);
    const version = job.env.ACTIONLINT_VERSION;
    expect(readFileSync(calls, "utf8")).toContain(`/releases/download/v${version}/actionlint_${version}_linux_amd64.tar.gz`);
    expect(installed()).toBe(true);
  });

  it("downloads nothing when the cache holds the release", () => {
    expect(runStep(hashOf(release)).status).toBe(0);
    rmSync(calls);
    expect(runStep(hashOf(release)).status).toBe(0);
    expect(existsSync(calls)).toBe(false);
  });

  it("fails on a download with another hash, and installs nothing", () => {
    expect(runStep("0".repeat(64)).status).not.toBe(0);
    expect(installed()).toBe(false);
  });

  it("fails on a cached release with another hash, and installs nothing", () => {
    mkdirSync(join(dir, "temp", "actionlint-release"));
    writeFileSync(join(dir, "temp", "actionlint-release", "actionlint.tar.gz"), "<html>not found</html>");
    expect(runStep(hashOf(release)).status).not.toBe(0);
    expect(installed()).toBe(false);
  });

  it("restores the folder that the install step reads", () => {
    expect(restore.with.path).toBe("${{ runner.temp }}/actionlint-release");
    expect(install.run).toContain("$RUNNER_TEMP/actionlint-release/");
  });
});
