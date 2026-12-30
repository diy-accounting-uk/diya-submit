// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaAdjustmentsCost.browser.test.js
// The token price on the three year-end adjustment pages, above the buttons that send.

import path from "path";
import { test, expect } from "@playwright/test";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const AXE_PATH = path.join(process.cwd(), "node_modules/axe-core/axe.min.js");
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PAGES = ["adjustments", "ukPropertyAdjustments", "foreignPropertyAdjustments"];

async function openSummary(page, pageName, { tokensRemaining, language = "en" }) {
  await page.addInitScript((reader) => localStorage.setItem("siteLanguage", reader), language);
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) =>
      url.pathname === "/api/v1/bundle"
        ? { bundles: [{ bundleId: "resident-pro", allocated: true, tokensGranted: 100, tokensRemaining }], tokensRemaining }
        : undefined,
  });
  await page.goto(`${SITE_ORIGIN}${language === "cy" ? "/cy" : ""}/hmrc/itsa/${pageName}.html`, { waitUntil: "load" });
  await page.evaluate(() => {
    document.getElementById("triggerForm").style.display = "none";
    document.getElementById("summaryContainer").style.display = "block";
  });
}

for (const pageName of PAGES) {
  test.describe(`${pageName}.html`, () => {
    test("says what the adjustment costs and what is left, directly above the buttons that send", async ({ page }) => {
      await openSummary(page, pageName, { tokensRemaining: 7 });

      const cost = page.locator("#submissionCost");
      await expect(cost).toHaveText("This submission costs 1 token. You have 7 left.");
      await expect(page.locator("#submissionCost + #adjustmentSends")).toHaveCount(1);
      await expect(page.locator("#submitAdjustmentBtn")).toBeEnabled();
      await expect(page.locator("#zeroAdjustmentsBtn")).toBeEnabled();
    });

    test("turns both buttons off when no token is left, and says so", async ({ page }) => {
      await openSummary(page, pageName, { tokensRemaining: 0 });

      await expect(page.locator("#submissionCost")).toContainText("You have no tokens left.");
      await expect(page.locator("#submitAdjustmentBtn")).toBeDisabled();
      await expect(page.locator("#zeroAdjustmentsBtn")).toBeDisabled();
    });

    test("says the price in Welsh", async ({ page }) => {
      await openSummary(page, pageName, { tokensRemaining: 7, language: "cy" });

      const cost = page.locator("#submissionCost");
      await expect(cost).toContainText("7");
      await expect(cost).not.toContainText("This submission");
    });

    for (const width of [1440, 390, 320]) {
      test(`at ${width}px the price and the buttons fit the page and axe finds nothing`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await openSummary(page, pageName, { tokensRemaining: 7 });
        await expect(page.locator("#submissionCost")).toContainText("1 token");

        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        const sends = page.locator("#adjustmentSends");
        expect(await sends.evaluate((group) => getComputedStyle(group).borderTopWidth)).toBe("0px");
        await page.addScriptTag({ path: AXE_PATH });
        const violations = await page.evaluate(
          async (tags) =>
            (await window.axe.run("#summaryContainer", { runOnly: { type: "tag", values: tags } })).violations.map(({ id, nodes }) => ({
              id,
              targets: nodes.map((node) => node.target.join(" ")),
            })),
          WCAG_TAGS,
        );
        expect(violations).toEqual([]);
        await sends.scrollIntoViewIfNeeded();
        await page.screenshot({ path: `target/screenshots/itsa-adjustments-cost/${pageName}-${width}.png` });
      });
    }
  });
}
