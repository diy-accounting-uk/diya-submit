// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/businessDetails.browser.test.js
// Browser tests for the ITSA Business Details page

import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import { setTimeout as delay } from "timers/promises";
import { serveItsaPageScripts, serveCarriedIdentifiers } from "./hmrcFieldTableAssets.js";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

test.describe("ITSA Business Details - Form", () => {
  let businessDetailsHtmlContent;

  test.beforeAll(async () => {
    businessDetailsHtmlContent = fs.readFileSync(path.join(process.cwd(), "web/public/hmrc/itsa/businessDetails.html"), "utf-8");
  });

  test("displays the NINO field and the retrieve button", async ({ page }) => {
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        console.log(`[PAGE_CONSOLE:${msg.type()}]`, msg.text());
      }
    });
    page.on("pageerror", (err) => {
      console.log("[PAGE_ERROR]", err?.message || String(err));
    });

    // Stub globals used by inline scripts
    await page.addInitScript(() => {
      window.showStatus = window.showStatus || (() => {});
      window.hideStatus = window.hideStatus || (() => {});
      window.showLoading = window.showLoading || (() => {});
      window.hideLoading = window.hideLoading || (() => {});
      window.generateRandomState = window.generateRandomState || (() => "test-state");
      window.getGovClientHeaders = window.getGovClientHeaders || (() => Promise.resolve({}));
      window.authorizedFetch = window.authorizedFetch || (() => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }));
      window.hmrcScopeCheck = window.hmrcScopeCheck || {
        isTokenSufficient: () => Promise.resolve(true),
        getOAuthScopeString: () => Promise.resolve("read:self-assessment"),
        storedGrantId: () => sessionStorage.getItem("hmrcGrantId"),
        clearHmrcToken: () => {},
      };
    });

    // Prevent external script files from executing
    await page.route("**/*.js", async (route) => {
      const request = route.request();
      const resourceType = request.resourceType();
      if (resourceType === "script") {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
      } else {
        await route.continue();
      }
    });
    await serveItsaPageScripts(page);
    await serveCarriedIdentifiers(page);

    const modifiedHtml = businessDetailsHtmlContent.replace("<head>", '<head><base href="http://localhost:3000/hmrc/itsa/">').replace(
      "<body>",
      `<body><script>
window.showStatus = window.showStatus || function(){};
window.hideStatus = window.hideStatus || function(){};
window.showLoading = window.showLoading || function(){};
window.hideLoading = window.hideLoading || function(){};
window.generateRandomState = window.generateRandomState || function(){ return "test-state"; };
window.getGovClientHeaders = window.getGovClientHeaders || function(){ return Promise.resolve({}); };
window.authorizedFetch = window.authorizedFetch || function(){ return Promise.resolve({ ok: true, json: function(){ return Promise.resolve({}); }}); };
</script>`,
    );

    await page.setContent(modifiedHtml, {
      url: "http://localhost:3000/hmrc/itsa/businessDetails.html",
      waitUntil: "domcontentloaded",
    });

    await delay(200);

    const form = page.locator("#itsaBusinessDetailsForm");
    await expect(form).toBeVisible();

    const ninoInput = page.locator("#nino");
    await expect(ninoInput).toBeVisible();

    const retrieveBtn = page.locator("#retrieveBtn");
    await expect(retrieveBtn).toBeVisible();
    await expect(retrieveBtn).toHaveText(/Retrieve business details/);

    // Results container starts hidden until a search completes
    const resultsContainer = page.locator("#businessDetailsResults");
    await expect(resultsContainer).toBeHidden();
  });

  test("uppercases the NINO as the user types", async ({ page }) => {
    await page.route("**/*.js", async (route) => {
      const request = route.request();
      if (request.resourceType() === "script") {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
      } else {
        await route.continue();
      }
    });
    await serveItsaPageScripts(page);
    await serveCarriedIdentifiers(page);

    const modifiedHtml = businessDetailsHtmlContent.replace("<head>", '<head><base href="http://localhost:3000/hmrc/itsa/">');
    await page.setContent(modifiedHtml, {
      url: "http://localhost:3000/hmrc/itsa/businessDetails.html",
      waitUntil: "domcontentloaded",
    });
    await delay(200);

    const ninoInput = page.locator("#nino");
    await ninoInput.fill("ab123456c");
    await expect(ninoInput).toHaveValue("AB123456C");
  });

  test.describe("the businesses that HMRC lists", () => {
    const TRADE = { typeOfBusiness: "self-employment", businessId: "XBIS12345678901", tradingName: "Company X" };
    const SECOND_TRADE = { typeOfBusiness: "self-employment", businessId: "XBIS12345678902", tradingName: "Company Y" };
    const RENTAL = { typeOfBusiness: "uk-property", businessId: "XPRO00000000001" };

    async function show(page, businesses) {
      await page.route("**/*.js", async (route) => {
        const request = route.request();
        if (request.resourceType() === "script") {
          await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
        } else {
          await route.continue();
        }
      });
      await serveItsaPageScripts(page);
      await serveCarriedIdentifiers(page);
      const url = "http://localhost:3000/hmrc/itsa/businessDetails.html";
      await page.route(url, (route) => route.fulfill({ status: 200, contentType: "text/html", body: businessDetailsHtmlContent }));
      await page.goto(url, { waitUntil: "load" });
      await page.evaluate((list) => {
        document.getElementById("businessDetailsResults").style.display = "block";
        window.displayBusinesses(list);
      }, businesses);
    }

    const carried = (page) => page.evaluate(() => window.CarriedIdentifiers.recall("businessId"));

    test("show a row each, as one named choice with nothing picked", async ({ page }) => {
      await show(page, [TRADE, RENTAL]);
      const rows = page.locator("#businessDetailsTable table tbody tr");
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText("Company X");
      await expect(rows.nth(1)).toContainText("uk-property");
      await expect(page.getByRole("group", { name: "Pick the business for the next pages" }).getByRole("radio")).toHaveCount(2);
      await expect(page.locator("#businessDetailsTable input:checked")).toHaveCount(0);
      expect(await carried(page)).toBe("");
    });

    test("carry the ID of the one that the person picks, and of the last one picked", async ({ page }) => {
      await show(page, [TRADE, RENTAL]);
      await page.getByText("uk-property", { exact: true }).click();
      await expect(page.getByRole("radio", { name: /XPRO00000000001/ })).toBeChecked();
      expect(await carried(page)).toBe("XPRO00000000001");
      await page.getByRole("radio", { name: /XBIS12345678901/ }).check();
      expect(await carried(page)).toBe("XBIS12345678901");
      expect(new URL(page.url()).search).toBe("");
    });

    test("are picked by keyboard", async ({ page }) => {
      await show(page, [TRADE, RENTAL]);
      await page.getByRole("radio").first().focus();
      await page.keyboard.press("Space");
      expect(await carried(page)).toBe("XBIS12345678901");
      await page.keyboard.press("ArrowDown");
      await expect(page.getByRole("radio").nth(1)).toBeChecked();
      expect(await carried(page)).toBe("XPRO00000000001");
    });

    test("show the one that an earlier page carried as picked", async ({ page }) => {
      await show(page, []);
      await page.evaluate(() => window.CarriedIdentifiers.remember("businessId", "XPRO00000000001"));
      await page.evaluate((list) => window.displayBusinesses(list), [TRADE, RENTAL]);
      await expect(page.getByRole("radio", { name: /XPRO00000000001/ })).toBeChecked();
      await expect(page.locator("#businessDetailsTable input:checked")).toHaveCount(1);
      expect(await carried(page)).toBe("XPRO00000000001");
    });

    test("show nothing picked when HMRC does not list the one carried, which stays carried", async ({ page }) => {
      await show(page, []);
      await page.evaluate(() => window.CarriedIdentifiers.remember("businessId", "XFIS00000000009"));
      await page.evaluate((list) => window.displayBusinesses(list), [TRADE, RENTAL]);
      await expect(page.locator("#businessDetailsTable input:checked")).toHaveCount(0);
      expect(await carried(page)).toBe("XFIS00000000009");
    });

    test("of one type are told apart by name and ID", async ({ page }) => {
      await show(page, [TRADE, SECOND_TRADE]);
      await expect(page.getByRole("radio", { name: "self-employment Company X XBIS12345678901" })).toHaveCount(1);
      await expect(page.getByRole("radio", { name: "self-employment Company Y XBIS12345678902" })).toHaveCount(1);
    });

    test("when there is one, it is picked at once", async ({ page }) => {
      await show(page, [RENTAL]);
      await expect(page.getByRole("radio")).toBeChecked();
      expect(await carried(page)).toBe("XPRO00000000001");
    });

    test("without an ID give no choice, because there is nothing to carry", async ({ page }) => {
      await show(page, [{ typeOfBusiness: "uk-property" }]);
      await expect(page.locator("#businessDetailsTable tbody tr")).toContainText("uk-property");
      await expect(page.getByRole("radio")).toHaveCount(0);
      expect(await carried(page)).toBe("");
    });
  });
});
