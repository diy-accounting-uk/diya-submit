// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/vatPeriodNotEnded.browser.test.js
// HMRC takes a VAT return from the day after its period ends. The VAT form gives that day beside a period in the list and
// beside the submit button, and sends nothing before it.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { openVatFormFromFixtureBook, refillVatFormFromFixtureBook } from "../../behaviour-tests/helpers/vat-fixture-book.js";
import { serveRealSite, SITE_ORIGIN, declineConsent } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const VRN = "376543219";
const PERIOD = { periodStart: "2026-08-23", periodEnd: "2026-12-31" };
const LISTED = { periodKey: "26C4", start: PERIOD.periodStart, end: PERIOD.periodEnd, due: "2027-02-07", status: "O" };
const BOXES = { vatDueSales: 2304.4, vatReclaimedCurrPeriod: 483.4, totalValueSalesExVAT: 11522, totalValuePurchasesExVAT: 2417 };
const HELD = [{ bundleId: "resident-vat", allocated: true, tokensGranted: 100, tokensRemaining: 97 }];
const RECEIPT = { formBundleNumber: "845236917204", processingDate: "2027-01-01T10:00:00.000Z" };
const LAST_DAY = "2026-12-31T23:30:00Z";
const DAY_AFTER = "2027-01-01T00:30:00Z";

async function openForm(page, { now, listed = [LISTED], refusal, language = "en" }) {
  const sent = [];
  await page.clock.setFixedTime(new Date(now));
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles: HELD, tokensRemaining: 97 };
      if (url.pathname === "/api/v1/hmrc/vat/obligation") return { obligations: listed };
      return {};
    },
  });
  await page.route("**/api/v1/hmrc/vat/return", async (route) => {
    sent.push(JSON.parse(route.request().postData()).periodEnd);
    const answer = refusal ?? { receipt: RECEIPT };
    await route.fulfill({ status: refusal ? 400 : 200, contentType: "application/json", body: JSON.stringify(answer) });
  });
  await page.addInitScript((siteLanguage) => {
    localStorage.setItem("siteLanguage", siteLanguage);
    localStorage.setItem("consent.analytics", "declined");
    sessionStorage.setItem("hmrcGrantId", "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f");
    sessionStorage.setItem("hmrcTokenScope", "write:vat read:vat");
  }, language);
  await page.goto(`${SITE_ORIGIN}${language === "cy" ? "/cy" : ""}/hmrc/vat/submitVat.html`, { waitUntil: "load" });
  await declineConsent(page);
  return sent;
}

async function fillForm(page, period = PERIOD) {
  await refillVatFormFromFixtureBook(page, { ...period, boxes: BOXES });
  await page.fill("#vatNumber", VRN);
  await page.locator("#vatNumber").blur();
  await page.check("#declaration");
}

test.describe("A VAT return for a period that has not ended", () => {
  test("is not sent on the last day, and the list, the panel and the line at the button give the day it can be sent", async ({ page }) => {
    const sent = await openForm(page, { now: LAST_DAY });
    await openVatFormFromFixtureBook(page, { ...PERIOD, boxes: BOXES });
    await page.fill("#vatNumber", VRN);
    await page.locator("#vatNumber").blur();
    await expect(page.locator("#obligationChoice option").first()).toHaveText(
      "23 August 2026 to 31 December 2026, due 7 February 2027, can be sent from 1 January 2027",
    );
    await expect(page.locator("#submitOffReason")).toHaveText(
      "You cannot submit: this VAT period ends on 31 December 2026. You can send the return from 1 January 2027.",
    );
    await expect(page.locator("#handoffArrival")).toContainText(
      "HMRC expects this return, and you can send it from 1 January 2027, the day after the period ends.",
    );
    await expect(page.locator("#handoffArrival")).not.toContainText("then file it");
    await expect(page.locator("#submitBtn")).toBeDisabled();
    expect(sent).toEqual([]);
  });

  for (const width of [1440, 390]) {
    test(`has the day it can be sent in full below the list at ${width} wide, where the closed list cuts it off`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openForm(page, { now: LAST_DAY });
      await fillForm(page);
      const line = page.locator(".period-chosen");
      await expect(line).toBeVisible();
      await expect(line).toHaveText("23 August 2026 to 31 December 2026, due 7 February 2027, can be sent from 1 January 2027");
      await page.locator("#obligationChoice").selectOption("another");
      await expect(line).toBeHidden();
    });
  }

  test("is sent from midnight in the UK after the last day, with no day beside the period", async ({ page }) => {
    const sent = await openForm(page, { now: DAY_AFTER });
    await fillForm(page);
    await expect(page.locator("#obligationChoice option").first()).toHaveText("23 August 2026 to 31 December 2026, due 7 February 2027");
    await expect(page.locator(".period-chosen")).toBeHidden();
    await expect(page.locator("#submitOffReason")).toHaveText("");
    await page.locator("#submitBtn").click();
    await expect(page.locator("#receiptDisplay")).toBeVisible();
    expect(sent).toEqual([PERIOD.periodEnd]);
  });

  test("follows the UK's day in summer time: sent at half past midnight, when it is still the last day in UTC", async ({ page }) => {
    const period = { periodStart: "2026-04-01", periodEnd: "2026-06-30" };
    const listed = [{ periodKey: "26B2", start: period.periodStart, end: period.periodEnd, due: "2026-08-07", status: "O" }];
    const sent = await openForm(page, { now: "2026-06-30T23:30:00Z", listed });
    await fillForm(page, period);
    await expect(page.locator("#submitOffReason")).toHaveText("");
    await page.locator("#submitBtn").click();
    await expect(page.locator("#receiptDisplay")).toBeVisible();
    expect(sent).toEqual([period.periodEnd]);
  });

  test("is judged by the last day of HMRC's period when the date entered is two days before it", async ({ page }) => {
    await openForm(page, { now: DAY_AFTER, listed: [{ ...LISTED, end: "2027-01-02" }] });
    await fillForm(page);
    await expect(page.locator("#submitOffReason")).toContainText("this VAT period ends on 2 January 2027");
    await expect(page.locator("#submitBtn")).toBeDisabled();
  });

  test("is let through when a tab left open over midnight comes back into sight", async ({ page }) => {
    const sent = await openForm(page, { now: LAST_DAY });
    await openVatFormFromFixtureBook(page, { ...PERIOD, boxes: BOXES });
    await page.fill("#vatNumber", VRN);
    await page.locator("#vatNumber").blur();
    await page.check("#declaration");
    await expect(page.locator("#submitBtn")).toBeDisabled();
    await expect(page.locator("#handoffArrival")).toContainText("you can send it from 1 January 2027");

    await page.clock.setFixedTime(new Date(DAY_AFTER));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.locator("#submitOffReason")).toHaveText("");
    await expect(page.locator("#handoffArrival")).toContainText("HMRC expects this return. Check it in the form below, then file it.");
    await page.locator("#submitBtn").click();
    await expect(page.locator("#receiptDisplay")).toBeVisible();
    expect(sent).toEqual([PERIOD.periodEnd]);
  });

  test("has the day beside it where HMRC expects it in place of the form's period, and an ended one has none", async ({ page }) => {
    const ended = { ...LISTED, periodKey: "26C3", start: "2026-05-23", end: "2026-08-22" };
    await openForm(page, { now: LAST_DAY, listed: [ended, LISTED] });
    await openVatFormFromFixtureBook(page, { periodStart: "2026-01-01", periodEnd: "2026-03-31", boxes: BOXES });
    await page.fill("#vatNumber", VRN);
    await page.locator("#vatNumber").blur();
    await expect(page.locator("#handoffArrival")).toContainText("HMRC is not expecting a return for 1 January to 31 March 2026.");
    await expect(page.locator("#handoffArrival li")).toHaveText([
      "23 May to 22 August 2026",
      "23 August to 31 December 2026, can be sent from 1 January 2027",
    ]);
  });

  test("refused by Submit gives the day in the panel and says that nothing was sent", async ({ page }) => {
    const refusal = { message: "The VAT period has not ended.", reason: "period_not_ended", periodEnd: PERIOD.periodEnd };
    await openForm(page, { now: DAY_AFTER, refusal });
    await fillForm(page);
    await page.locator("#submitBtn").click();
    const panel = page.locator("#failureDetail");
    await expect(panel).toContainText("The VAT period has not ended. You can send the return from 1 January 2027, the day after it ends.");
    await expect(panel).toContainText("Nothing has been sent to HMRC.");
    await expect(panel).not.toContainText("HMRC did not take the return");
    await expect(page.locator("#statusMessagesContainer")).toContainText("Nothing has been sent to HMRC.");
  });

  test("says the day in Welsh", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await openForm(page, { now: LAST_DAY, language: "cy" });
    await fillForm(page);
    await expect(page.locator(".period-chosen")).toHaveText(
      "23 Awst 2026 hyd at 31 Rhagfyr 2026, dyddiad cau 7 Chwefror 2027, gellir ei hanfon o 1 Ionawr 2027 ymlaen",
    );
    await expect(page.locator("#submitOffReason")).toHaveText(
      "Ni allwch gyflwyno: mae’r cyfnod TAW hwn yn dod i ben ar 31 Rhagfyr 2026. Gallwch anfon y Ffurflen o 1 Ionawr 2027 ymlaen.",
    );
    await page.screenshot({ path: "target/browser-test-results/vat-period-not-ended-390-cy.png", fullPage: true });
  });
});
