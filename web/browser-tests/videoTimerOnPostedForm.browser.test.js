// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/videoTimerOnPostedForm.browser.test.js
// The recorder's wait timer on a page whose form is posted and not yet answered: the pill shows on that page while it stands
// still, and a quick answer shows none.

import { test, expect } from "@playwright/test";
import { installOverlay } from "../../scripts/lib/video/overlay.js";
import { WAIT_TIMER_ATTRIBUTE } from "../../scripts/lib/video/stepStill.js";
import { createWaitPhase } from "../../scripts/lib/video/waitPhase.js";

const ORIGIN = "http://localhost:3000";
const FORM = `<!doctype html><title>Code</title><form method="post" action="${ORIGIN}/answer.html"><button>Continue</button></form>`;
const PACING = { timerThresholdMs: 300, timerFullScaleMs: 5000, waitCompressionAfterMs: 900, waitCompressionFactor: 8 };

// Each page notes in the session's storage that it showed the pill, since no call reaches a page whose form is posted.
function notePillOf(attribute) {
  setInterval(() => {
    const pill = document.querySelector(`[${attribute}]`);
    if (pill && Number(getComputedStyle(pill).opacity) > 0.5) sessionStorage.setItem(location.pathname, pill.textContent);
  }, 30);
}

async function pressAndWait(page, answerAfterMs) {
  await installOverlay(page);
  await page.addInitScript(notePillOf, WAIT_TIMER_ATTRIBUTE);
  await page.route(`${ORIGIN}/form.html`, (route) => route.fulfill({ contentType: "text/html", body: FORM }));
  await page.route(`${ORIGIN}/answer.html`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, answerAfterMs));
    await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Answer</title><h1>Answer</h1>" });
  });
  await page.goto(`${ORIGIN}/form.html`);
  const waitPhase = createWaitPhase(page, { action: "click", label: "Waiting for the answer" }, PACING, null, true);
  await waitPhase.run(async () => {
    await page.click("button");
    await page.waitForURL(`${ORIGIN}/answer.html`);
  });
  return page.evaluate(() => sessionStorage.getItem("/form.html"));
}

test("the timer shows on the page whose form is posted, while the answer is awaited", async ({ page }) => {
  expect(await pressAndWait(page, 1500)).toContain("Waiting for the answer");
  await expect(page.locator(`[${WAIT_TIMER_ATTRIBUTE}]`)).toHaveCSS("opacity", "0");
});

test("a quick answer shows no timer", async ({ page }) => {
  expect(await pressAndWait(page, 0)).toBeNull();
});
