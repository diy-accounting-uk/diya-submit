// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/usageItsaYearCost.browser.test.js
// Browser tests for usage.html's mirror of the ITSA dashboard's year token cost (D6)

import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import { setTimeout as delay } from "timers/promises";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { servePageScripts } from "./hmrcFieldTableAssets.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

test.describe("usage.html - ITSA year token cost summary", () => {
  let htmlContent;

  test.beforeAll(async () => {
    htmlContent = fs.readFileSync(path.join(process.cwd(), "web/public/usage.html"), "utf-8");
  });

  async function loadPage(page) {
    const url = "http://localhost:3000/usage.html";

    await page.route("**/*.js", async (route) => {
      const request = route.request();
      if (request.resourceType() === "script") {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
      } else {
        await route.continue();
      }
    });
    await servePageScripts(page);

    const modifiedHtml = htmlContent.replace("<head>", '<head><base href="http://localhost:3000/">');

    // page.setContent() does not count as a navigation, so an addInitScript() registered before
    // it never runs and sessionStorage set that way is invisible to the page - route the exact
    // URL to the modified HTML and goto it instead, the way finalDeclaration.browser.test.js's
    // loadPage already does for the same reason.
    await page.route(url, async (route) => {
      await route.fulfill({ status: 200, contentType: "text/html", body: modifiedHtml });
    });
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await delay(200);
  }

  test("stays hidden when the dashboard's business picker has not been used this session", async ({ page }) => {
    await loadPage(page);

    await page.evaluate(() => window.renderItsaYearCostSummary());

    await expect(page.locator("#itsaYearCostSummary")).toBeHidden();
  });

  test("shows the year's token cost once the dashboard has recorded it", async ({ page }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem("itsaYearTokenCost", JSON.stringify({ yearTokens: 11, businessCount: 2 }));
    });
    await serveRealSite(page);
    await page.goto(`${SITE_ORIGIN}/usage.html`);

    await expect(page.locator("#itsaYearCostSummary")).toHaveText(
      "Your ITSA year costs 11 tokens for the 2 businesses you picked on the dashboard.",
    );
  });

  test("reads in Welsh when the reader's language is Welsh", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("siteLanguage", "cy");
      sessionStorage.setItem("itsaYearTokenCost", JSON.stringify({ yearTokens: 6, businessCount: 1 }));
    });
    await serveRealSite(page);
    await page.goto(`${SITE_ORIGIN}/usage.html`);

    await expect(page.locator("#itsaYearCostSummary")).toHaveText(
      "Mae eich blwyddyn Treth Incwm yn costio 6 credyd (tokens) ar gyfer yr 1 busnes a ddewiswyd gennych ar y dangosfwrdd.",
    );
  });
});
