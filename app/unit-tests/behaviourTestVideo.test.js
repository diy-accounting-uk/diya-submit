// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/behaviourTestVideo.test.js -- the behaviour tests' own `test` keeps the videos that
// playwright.config.js asks for. A made-up browser stands in for Chromium, which the unit tests do not install.

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(".");

const madeUpTests = `import fs from "node:fs";
import { expect } from "@playwright/test";
import { test as behaviourTest } from ${JSON.stringify(join(ROOT, "behaviour-tests/helpers/playwrightTestWithout.js"))};

let recordings = 0;
function newContext({ recordVideo }) {
  const listeners = [];
  const routes = [];
  const newPage = async () => {
    const path = recordVideo && recordVideo.dir + "/" + ++recordings + ".webm";
    if (path) {
      fs.mkdirSync(recordVideo.dir, { recursive: true });
      fs.writeFileSync(path, "video");
    }
    const page = { video: () => (path ? { delete: async () => fs.unlinkSync(path) } : null) };
    listeners.forEach((listener) => listener(page));
    return page;
  };
  return { routes, newPage, route: async (pattern) => routes.push(pattern), on: (event, listener) => listeners.push(listener), close: async () => {} };
}

const browser = { newContext: async (options) => newContext(options) };
const test = behaviourTest.extend({ browser: [async ({}, use) => use(browser), { scope: "worker" }] });

test.beforeAll(async ({ page }) => expect(page).toBeTruthy());
test("passes", async ({ page, context }) => expect(context.routes).toEqual(["**/*"]));
test("fails", async ({ page, context }) => {
  await context.newPage();
  expect(page).toBe("another page");
});
`;

describe("the videos of the behaviour tests", () => {
  let dir;

  beforeAll(() => {
    // Inside the repository, so that the made-up tests find @playwright/test.
    mkdirSync(join(ROOT, "target"), { recursive: true });
    dir = mkdtempSync(join(ROOT, "target", "behaviour-video-"));
    writeFileSync(join(dir, "made-up.test.js"), madeUpTests);
    writeFileSync(
      join(dir, "playwright.config.js"),
      `import config from ${JSON.stringify(join(ROOT, "playwright.config.js"))};
export default { testDir: ".", outputDir: "results", preserveOutput: config.preserveOutput, use: { ...config.use, trace: "off", screenshot: "off" } };\n`,
    );
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const testsWithVideo = (environment) => {
    const { PW_VIDEO, CI, ...env } = process.env;
    const { stdout, stderr } = spawnSync(
      "npx",
      ["playwright", "test", "--config", join(dir, "playwright.config.js"), "--reporter=line", "--retries=0"],
      { cwd: ROOT, env: { ...env, ...environment }, encoding: "utf8" },
    );
    expect(stdout, stdout + stderr).toMatch(/1 failed[\s\S]*1 passed/);
    const kept = readdirSync(join(dir, "results"), { recursive: true }).filter((name) => name.endsWith(".webm"));
    return kept.map((name) => name.split("/")[0]).sort();
  };

  const testsOf = (videos) => [...new Set(videos)];

  test("are those of a failed test alone, one a page", () => {
    expect(testsWithVideo({})).toEqual(["made-up-fails", "made-up-fails"]);
  });

  test("are those of every test when PW_VIDEO is on", () => {
    expect(testsOf(testsWithVideo({ PW_VIDEO: "on" }))).toEqual(["made-up-fails", "made-up-passes"]);
  });

  test("are none when PW_VIDEO is off", () => {
    expect(testsWithVideo({ PW_VIDEO: "off" })).toEqual([]);
  });

  test("are not guessed for a mode that Playwright does not have", () => {
    expect(() => testsWithVideo({ PW_VIDEO: "sometimes" })).toThrow(/Unknown video mode: sometimes/);
  });
});
