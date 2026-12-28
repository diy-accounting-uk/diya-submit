// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/playwrightForbidOnly.test.js -- in CI, Playwright fails a run that holds a test.only, in place of
// running that test alone and passing. On a person's machine a test.only works.

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(".");

describe("a test.only in a Playwright run", () => {
  let dir;

  beforeAll(() => {
    // Inside the repository, so that the made-up test finds @playwright/test.
    mkdirSync(join(ROOT, "target"), { recursive: true });
    dir = mkdtempSync(join(ROOT, "target", "forbid-only-"));
    writeFileSync(
      join(dir, "only.test.js"),
      `import { test } from "@playwright/test";\ntest.only("alone", () => {});\ntest("beside it", () => {});\n`,
    );
    writeFileSync(
      join(dir, "playwright.config.js"),
      `import config from ${JSON.stringify(join(ROOT, "playwright.config.js"))};
export default { forbidOnly: config.forbidOnly, testDir: ".", outputDir: "results" };\n`,
    );
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const run = (ci) => {
    const { CI, ...env } = process.env;
    return spawnSync("npx", ["playwright", "test", "--config", join(dir, "playwright.config.js"), "--reporter=line"], {
      cwd: ROOT,
      env: { ...env, ...(ci ? { CI: "true" } : {}) },
      encoding: "utf8",
    });
  };

  test("fails in CI, and says why", () => {
    const { status, stdout, stderr } = run(true);
    expect(status).not.toBe(0);
    expect(stdout + stderr).toContain("item focused with '.only' is not allowed");
  });

  test("runs that test alone on a person's machine", () => {
    const { status, stdout } = run(false);
    expect(status, stdout).toBe(0);
    expect(stdout).toContain("1 passed");
  });
});
