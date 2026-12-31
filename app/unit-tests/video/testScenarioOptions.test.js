// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/testScenarioOptions.test.js
// A testScenario step stops the recording when its page has no option with the step's value, so each video
// names an option that the page it opened offers.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, test, expect } from "vitest";

const VIDEOS = "videos";
const PUBLIC_ROOT = "web/public";

function scenarioOptions(url) {
  const file = path.join(PUBLIC_ROOT, new URL(url, "http://localhost").pathname);
  if (!file.endsWith(".html") || !existsSync(file)) return null;
  const select = readFileSync(file, "utf8").match(/<select id="testScenario"[\s\S]*?<\/select>/);
  return select && [...select[0].matchAll(/<option value="([^"]*)"/g)].map(([, value]) => value);
}

/** Each testScenario step of a video on a page that has the select, opened by a goto step of its scene or by the last step of the scene before. */
function scenarioSteps(name) {
  const { scenes = [] } = JSON.parse(readFileSync(path.join(VIDEOS, name), "utf8"));
  return scenes.flatMap(({ id, steps = [] }, index) => {
    const before = scenes[index - 1]?.steps?.at(-1);
    let page = before?.action === "goto" ? before.url : undefined;
    let options = page ? scenarioOptions(page) : null;
    return steps.flatMap((step) => {
      if (step.action === "goto") {
        page = step.url;
        options = scenarioOptions(page);
      }
      return step.action === "testScenario" && !step.target && options ? [{ scene: id, page, value: step.value, options }] : [];
    });
  });
}

const videos = readdirSync(VIDEOS)
  .filter((name) => name.endsWith(".json"))
  .map((name) => [name, scenarioSteps(name)])
  .filter(([, steps]) => steps.length > 0);

describe("the test scenario that a video chooses", () => {
  test("is read from the Income Tax videos at least", () => {
    expect(videos.map(([name]) => name)).toEqual(expect.arrayContaining(["itsa-uk-property-year.json", "itsa-foreign-property-year.json"]));
  });

  test.each(videos)("is an option of the page, in %s", (_name, steps) => {
    expect(
      steps.filter(({ value, options }) => !options.includes(value)).map(({ scene, page, value }) => ({ scene, page, value })),
    ).toEqual([]);
  });
});
