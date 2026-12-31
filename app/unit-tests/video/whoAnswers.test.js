// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/whoAnswers.test.js

import { readFileSync } from "node:fs";
import { describe, test, expect } from "vitest";

const readScript = (id) => JSON.parse(readFileSync(new URL(`../../../videos/${id}.json`, import.meta.url), "utf8"));

const SCRIPT_IDS = [
  "hmrc-authorise",
  "itsa-quarterly-update",
  "mcp-harness",
  "short-submit-return",
  "vat-hmrc-assist",
  "vat-return-from-scratch",
  "view-return",
];
const HMRC_DEALT_WITH_THE_FILING =
  /(?<!simulator of )\b(?:HMRC|Companies House) (?:has )?(?:accept|confirm|receiv|answer|sends back)|HMRC's reference for (?:the|this) return/i;

const shownSteps = (script) => script.scenes.filter((scene) => !scene.offCamera).flatMap((scene) => scene.steps);

describe("a scene script says who answers", () => {
  test.each(SCRIPT_IDS.map((id) => [id, readScript(id)]))("%s credits no filing to HMRC or Companies House", (_id, script) => {
    // A question is no claim.
    const claims = shownSteps(script)
      .flatMap(({ caption, text, headline }) => [caption, text, headline])
      .filter((words) => words && !words.startsWith("Claude asks whether") && HMRC_DEALT_WITH_THE_FILING.test(words));
    expect(claims).toEqual([]);
  });

  test.each(SCRIPT_IDS.map((id) => [id, readScript(id)]))("%s names the sign-in page as the page names itself", (_id, script) => {
    const headlines = shownSteps(script)
      .filter(({ action, target }) => action === "login" || target === ".auth-panel")
      .map(({ headline }) => headline)
      .filter(Boolean);
    for (const headline of headlines) expect(headline).toBe("Choose how to sign in");
  });
});

describe("the chat harness recording", () => {
  const script = readScript("mcp-harness");

  test("is made only where its first sentence is true: on the simulators", () => {
    const [firstSentence] = shownSteps(script).flatMap(({ caption, text }) => caption ?? text ?? []);
    expect(firstSentence).toContain("local simulators");
    expect(script.environments).toEqual(["simulator"]);
  });

  test("hides each place that shows the simulator's own address", () => {
    expect(script.suppress).toEqual(
      expect.arrayContaining([
        "#browserStatus:has(+ #browserStep:not([hidden]))",
        ".harness-turn[data-turn-id='authorise'] pre",
        ".harness-turn[data-turn-id='codes'] pre",
      ]),
    );
  });
});
