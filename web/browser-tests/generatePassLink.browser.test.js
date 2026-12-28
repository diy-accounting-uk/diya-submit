// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/generatePassLink.browser.test.js
// The digital pass page hands a generated pass over to My generated passes.

import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";

const SITE = "https://submit.example.test";

test.describe("Generate digital pass page", () => {
  const AFFILIATE = { tier: "casual", form: "cash", payout: "connect", rateBps: 3300, months: 3, annualRateBps: 2500 };
  const CUSTOMER = { tier: "customer", form: "credit", payout: "customer-balance", rateBps: 3300, months: 3, annualRateBps: null };

  async function openPassPage(page, terms) {
    const root = path.join(process.cwd(), "web/public");
    const html = fs.readFileSync(path.join(root, "passes/generate-digital.html"), "utf-8");
    const pageJs = fs.readFileSync(path.join(root, "passes/generate-digital.page.js"), "utf-8");
    const qrJs = fs.readFileSync(path.join(root, "lib/qrcode.min.js"), "utf-8");

    await page.addInitScript((earned) => {
      localStorage.setItem("cognitoIdToken", "mock-id-token");
      window.__submitReady__ = true;
      window.showStatus = () => {};
      window.checkAuthStatus = () => {};
      window.fetchWithIdToken = async (url) => {
        if (url === "/api/v1/pass/generate") {
          return {
            ok: true,
            json: async () => ({
              code: "tiger-happy-mountain-silver",
              tokensConsumed: 3,
              tokensRemaining: 7,
            }),
          };
        }
        if (url === "/api/v1/affiliate/application") {
          return {
            ok: true,
            json: async () => ({
              state: "approved",
              terms: earned,
            }),
          };
        }
        return { ok: true, json: async () => ({ bundles: [{ allocated: true, tokensRemaining: 10 }] }) };
      };
    }, terms);

    await page.route(`${SITE}/**`, async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === "/passes/generate-digital.html") {
        await route.fulfill({ status: 200, contentType: "text/html", body: html });
      } else if (url.pathname === "/passes/generate-digital.page.js") {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: pageJs });
      } else if (url.pathname === "/lib/qrcode.min.js") {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: qrJs });
      } else if (url.pathname.endsWith(".js")) {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
      } else {
        await route.fulfill({ status: 404, body: "" });
      }
    });

    await page.goto(`${SITE}/passes/generate-digital.html`, { waitUntil: "domcontentloaded" });
  }

  test("a customer earns credit, and reads nothing of cash", async ({ page }) => {
    await openPassPage(page, CUSTOMER);
    await expect(page.locator("#passTerms")).toHaveText(
      "When someone who joined through your link subscribes, you earn 33% of what they pay for their first 3 months, as credit on your subscription.",
    );
  });

  test("opens My generated passes with the new pass named in the address", async ({ page }) => {
    await openPassPage(page, AFFILIATE);
    const pageText = await page.locator("body").innerText();
    expect(pageText).toContain("3 tokens for 7 days, enough for 3 VAT returns");
    await expect(page.locator("#passTerms")).toHaveText(
      "When someone who joined through your link subscribes, you earn 33% of what they pay for their first 3 months, in cash. If they pay for a year, you earn 25% of that payment, once. Cash payments are not open yet.",
    );
    await page.locator("#generatePassBtn").click();

    await page.waitForURL(`${SITE}/bundles.html?newPass=tiger-happy-mountain-silver#myGeneratedPasses`);
  });
});
