// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/submitVatLayout.browser.test.js
// The VAT form's own layout: the words of an unfilled box end where its figure will, the Assist button stands on the form's
// edge, and a box's message starts with a capital letter.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { refillVatFormFromFixtureBook } from "../../behaviour-tests/helpers/vat-fixture-book.js";
import { serveRealSite, SITE_ORIGIN, declineConsent } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const PERIOD = { periodStart: "2026-07-01", periodEnd: "2026-09-30" };
const LISTED = { periodKey: "26C3", start: PERIOD.periodStart, end: PERIOD.periodEnd, due: "2026-11-07", status: "O" };
const BOXES = { vatDueSales: 2304.4, vatReclaimedCurrPeriod: 483.4, totalValueSalesExVAT: 11522, totalValuePurchasesExVAT: 2417 };

const edges = (locator) =>
  locator.evaluate((element) => ({ left: element.getBoundingClientRect().left, right: element.getBoundingClientRect().right }));

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date("2026-10-14T10:00:00Z"));
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles: [{ bundleId: "resident-pro", allocated: true, tokensRemaining: 97 }] };
      return url.pathname === "/api/v1/hmrc/vat/obligation" ? { obligations: [LISTED] } : {};
    },
  });
  await page.addInitScript(() => {
    sessionStorage.setItem("hmrcGrantId", "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f");
    sessionStorage.setItem("hmrcTokenScope", "write:vat read:vat");
  });
  await page.goto(`${SITE_ORIGIN}/hmrc/vat/submitVat.html`, { waitUntil: "load" });
  await declineConsent(page);
});

test('"Fills from your records" ends at the right edge of the Amount column', async ({ page }) => {
  const pending = page.locator("#vatBoxes .vat-box-pending");
  await expect(pending).toHaveCount(9);
  const heading = await edges(page.locator("#vatBoxes thead th.ledger__figure"));
  for (const box of await pending.all()) expect((await edges(box)).right).toBeCloseTo(heading.right, 0);
});

test("a filled form that fails a check says so from a capital letter, with the Assist button on the form's edge", async ({ page }) => {
  await refillVatFormFromFixtureBook(page, { ...PERIOD, boxes: BOXES });
  await page.fill("#vatNumber", "376543219");
  await page.locator("#vatNumber").blur();
  const assist = page.locator("#hmrcAssistCheck .secondary-button").first();
  await expect(assist).toBeVisible();
  expect((await edges(assist)).left).toBe((await edges(page.locator("#submitBtn"))).left);

  await page.locator("#totalValueSalesExVAT").evaluate((input) => {
    input.value = "11522.50";
    input.dispatchEvent(new Event("blur"));
  });
  await page.locator("#submitBtn").click();
  const message = "Total value of sales must be a whole number without pence";
  await expect(page.locator("#form-error-summary")).toContainText(message);
  await expect(page.locator("#totalValueSalesExVAT-error")).toContainText(message);
});
