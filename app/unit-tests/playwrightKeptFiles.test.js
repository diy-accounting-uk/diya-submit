// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/playwrightKeptFiles.test.js -- a failed test alone keeps its video, trace and pictures, and a run
// that needs the files of a passed test asks for them.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const VARIABLES = ["PW_VIDEO", "PW_TRACE", "PW_SCREENSHOT", "TEST_AUTH_PASSWORD"];

async function kept(environment = {}) {
  for (const name of VARIABLES) vi.stubEnv(name, environment[name]);
  vi.resetModules();
  const { default: config } = await import("../../playwright.config.js");
  const { video, trace, screenshot } = config.use;
  return { video: video.mode, trace, screenshot, config };
}

describe("the files that a Playwright run keeps", () => {
  beforeEach(() => vi.stubEnv("AWS_SDK_UA_APP_ID", "unit-test"));
  afterEach(() => vi.unstubAllEnvs());

  test("are those of a failed test and its retries", async () => {
    expect(await kept()).toMatchObject({
      video: "retain-on-failure-and-retries",
      trace: "retain-on-failure-and-retries",
      screenshot: "only-on-failure",
    });
  });

  test("follow each variable on its own", async () => {
    const usual = await kept();
    expect(await kept({ PW_VIDEO: "on" })).toMatchObject({ video: "on", trace: usual.trace, screenshot: usual.screenshot });
    expect(await kept({ PW_TRACE: "on" })).toMatchObject({ video: usual.video, trace: "on", screenshot: usual.screenshot });
    expect(await kept({ PW_SCREENSHOT: "on" })).toMatchObject({ video: usual.video, trace: usual.trace, screenshot: "on" });
  });

  test("are the usual ones when a workflow sets a variable to nothing", async () => {
    const { video, trace, screenshot } = await kept();
    expect(await kept({ PW_VIDEO: "", PW_TRACE: "", PW_SCREENSHOT: "" })).toMatchObject({ video, trace, screenshot });
  });

  test("hold no trace of a run that signs in with a password, whatever the variable says", async () => {
    expect(await kept({ TEST_AUTH_PASSWORD: "secret", PW_TRACE: "on" })).toMatchObject({ trace: "off" });
  });

  test("are the same in every project", async () => {
    const { config } = await kept({ PW_VIDEO: "on" });
    const own = config.projects.filter(({ use = {} }) => "video" in use || "trace" in use || "screenshot" in use);
    expect(own.map(({ name }) => name)).toEqual([]);
  });
});
