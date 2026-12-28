// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/vatAssistWalk.browser.test.js
// The HMRC Assist check on the VAT form, from its press through HMRC's sign-in and back, and beside a return that is sent:
// its feedback is about the figures in the form, and a return goes only on the person's own press.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { openVatFormFromFixtureBook, refillVatFormFromFixtureBook } from "../../behaviour-tests/helpers/vat-fixture-book.js";
import { vatMultipleMessages } from "@app/http-simulator/scenarios/assist.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const FORM = `${SITE_ORIGIN}/hmrc/vat/submitVat.html`;
const VAT_NUMBER = "123456789";
const GRANT = { hmrcGrantId: "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f", scope: "write:vat read:vat" };
const NOTHING_SENT = "Nothing was sent to HMRC. Your request waited for the HMRC sign-in, and Submit no longer holds it.";
const RECORDS = {
  periodStart: "2026-07-01",
  periodEnd: "2026-09-30",
  boxes: { vatDueSales: 100, vatReclaimedCurrPeriod: 20, totalValueSalesExVAT: 500, totalValuePurchasesExVAT: 100 },
};
const OPEN_PERIODS = [
  { periodKey: "26A3", start: "2026-07-01", end: "2026-09-30", due: "2026-11-07", status: "O" },
  { periodKey: "26A2", start: "2026-04-01", end: "2026-06-30", due: "2026-08-07", status: "O" },
];
const FILED = { formBundleNumber: "123456789012", processingDate: "2026-11-27T12:00:01.000Z" };
const REFUSED_CHECK = { status: 400, json: { message: "HMRC Assist refused the request", code: "INVALID_REQUEST" } };

const report = (count) => ({
  json: {
    reportId: `report-${count}`,
    correlationId: `correlation-${count}`,
    receiptId: `receipt-${count}`,
    messages: vatMultipleMessages(),
  },
});

// The site signed in with a day pass and connected to HMRC with the given scope. checks and returns hold what reached HMRC;
// answerCheck and answerReturn give, or keep waiting, the answer to each.
async function serve(
  page,
  { scope = GRANT.scope, answerCheck = async (count) => report(count), answerReturn = async () => ({ json: FILED }) } = {},
) {
  const sent = { checks: [], returns: [] };
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") {
        return { bundles: [{ bundleId: "day-guest", allocated: true, tokensGranted: 3, tokensRemaining: 3 }] };
      }
      if (url.pathname === "/api/v1/hmrc/token") return GRANT;
      if (url.pathname === "/api/v1/hmrc/vat/obligation") return { obligations: OPEN_PERIODS };
      return undefined;
    },
  });
  await page.route("**/submit.environment-name.txt", (route) => route.fulfill({ body: "simulator", contentType: "text/plain" }));
  await page.route("**/api/v1/hmrc/vat/assist/report", async (route) => {
    sent.checks.push(route.request().postDataJSON());
    await route.fulfill(await answerCheck(sent.checks.length)).catch(() => {});
  });
  await page.route("**/api/v1/hmrc/vat/assist/acknowledge", (route) => route.fulfill({ status: 204 }));
  await page.route("**/api/v1/hmrc/vat/return", async (route) => {
    sent.returns.push(route.request().postDataJSON());
    await route.fulfill(await answerReturn(sent.returns.length)).catch(() => {});
  });
  await page.addInitScript(
    ([grantId, granted]) => {
      localStorage.setItem("consent.analytics", "declined");
      if (!granted || sessionStorage.getItem("hmrcGrantId")) return;
      sessionStorage.setItem("hmrcGrantId", grantId);
      sessionStorage.setItem("hmrcTokenScope", granted);
    },
    [GRANT.hmrcGrantId, scope],
  );
  return sent;
}

function laterAnswer() {
  let give;
  const answer = new Promise((resolve) => (give = resolve));
  return { give, answer };
}

const check = (page) => page.locator("#hmrcAssistCheckBtn");
const feedback = (page) => page.locator("#hmrcAssistFeedback");
const status = (page) => page.locator("#hmrcAssistStatus");
const submit = (page) => page.locator("#submitBtn");
const expectFiled = (page) => expect(page.locator("#formBundleNumber")).toHaveText(FILED.formBundleNumber, { timeout: 30_000 });
const callback = (query) => `${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams(query)}`;

async function openFilledForm(page) {
  await page.goto(FORM);
  await openVatFormFromFixtureBook(page, RECORDS);
  await page.fill("#vatNumber", VAT_NUMBER);
  await expect(check(page)).toBeEnabled({ timeout: 15_000 });
}

async function pressCheckForSignIn(page) {
  await check(page).click();
  await page.waitForURL(/oauth\/authorize/);
  return new URL(page.url()).searchParams.get("state");
}

// Presses the check, and ends the pause on Submit while the check is still out.
async function checkAndStopWaiting(page, sent) {
  await check(page).click();
  await expect.poll(() => sent.checks.length).toBe(1);
  await page.locator("#hmrcAssistHoldStop").click();
  await expect(submit(page)).toBeEnabled();
}

test.describe("The HMRC Assist check and HMRC's sign-in", () => {
  test("a check with no permission runs once on the return, about the figures in the form, and files nothing", async ({ page }) => {
    const sent = await serve(page, { scope: "read:vat" });
    await openFilledForm(page);
    const state = await pressCheckForSignIn(page);
    expect(sent.checks).toEqual([]);
    await page.goto(callback({ code: "code-1", state }));
    await expect(feedback(page)).toBeVisible({ timeout: 30_000 });
    expect(sent.checks).toHaveLength(1);
    expect(sent.checks[0]).toMatchObject({ vrn: VAT_NUMBER, periodKey: "26A3", vatDueSales: 100, netVatDue: 80 });
    await expect(page.locator("#vatDueSales")).toHaveValue("100.00");
    await expect(page.locator("#declaration")).not.toBeChecked();
    expect(sent.returns).toEqual([]);

    await page.locator("#hmrcAssistHoldStop").click();
    await page.check("#declaration");
    await submit(page).click();
    await expectFiled(page);
    expect(sent.returns).toHaveLength(1);
    expect(sent.returns[0]).toMatchObject({ vatNumber: VAT_NUMBER, periodStart: RECORDS.periodStart, periodEnd: RECORDS.periodEnd });
  });

  test("Back from HMRC keeps the figures, says that nothing was sent and runs no check", async ({ page }) => {
    const sent = await serve(page, { scope: "read:vat" });
    await openFilledForm(page);
    await pressCheckForSignIn(page);
    await page.goBack();
    await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
    await expect(page.locator("#vatDueSales")).toHaveValue("100.00");
    await expect(check(page)).toBeEnabled({ timeout: 15_000 });
    await expect(submit(page)).toBeEnabled();
    expect(sent).toEqual({ checks: [], returns: [] });
  });

  test("Back after the check runs no second check and files nothing", async ({ page }) => {
    const sent = await serve(page, { scope: "read:vat" });
    await openFilledForm(page);
    const state = await pressCheckForSignIn(page);
    await page.goto(callback({ code: "code-1", state }));
    await expect(feedback(page)).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    await page.goBack();
    await expect(page).toHaveURL(/submitVat\.html/);
    await expect(page.locator("#vatDueSales")).toHaveValue("100.00");
    await page.waitForLoadState("networkidle");
    await expect(feedback(page)).toBeHidden();
    expect(sent.checks).toHaveLength(1);
    expect(sent.returns).toEqual([]);
  });

  test("a second person who signs in to Submit in the same tab gets neither the check nor the figures", async ({ page }) => {
    const sent = await serve(page, { scope: "read:vat" });
    await openFilledForm(page);
    const state = await pressCheckForSignIn(page);
    await page.addInitScript(() => localStorage.setItem("userInfo", JSON.stringify({ sub: "user2" })));
    await page.goto(callback({ code: "code-1", state }));
    await page.waitForURL("**/submitVat.html");
    await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
    await expect(page.locator("#vatDueSales")).toHaveValue("");
    await page.waitForLoadState("networkidle");
    expect(sent).toEqual({ checks: [], returns: [] });
  });
});

test.describe("The HMRC Assist check while it is out", () => {
  test("a reload keeps the figures, asks for nothing again, and the return can go", async ({ page }) => {
    const { answer } = laterAnswer();
    const sent = await serve(page, { answerCheck: () => answer });
    await openFilledForm(page);
    await check(page).click();
    await expect.poll(() => sent.checks.length).toBe(1);
    await page.reload();
    await expect(page.locator("#vatDueSales")).toHaveValue("100.00");
    await expect(check(page)).toBeEnabled({ timeout: 15_000 });
    await expect(page.locator("#statusMessagesContainer")).not.toContainText("Submit does not know yet");
    expect(sent.checks).toHaveLength(1);
    await page.check("#declaration");
    await submit(page).click();
    await expectFiled(page);
    expect(sent.returns).toHaveLength(1);
  });

  for (const { changed, change } of [
    {
      changed: "a figure",
      change: (page) => refillVatFormFromFixtureBook(page, { ...RECORDS, boxes: { ...RECORDS.boxes, vatDueSales: 101 } }),
    },
    { changed: "the period", change: (page) => page.selectOption("#obligationChoice", { index: 1 }) },
    { changed: "the VAT number", change: (page) => page.fill("#vatNumber", "987654321") },
  ]) {
    test(`feedback that lands after the person changes ${changed} is not shown`, async ({ page }) => {
      const { give, answer } = laterAnswer();
      const sent = await serve(page, { answerCheck: () => answer });
      await openFilledForm(page);
      await check(page).click();
      await expect.poll(() => sent.checks.length).toBe(1);
      await change(page);
      const answered = page.waitForResponse("**/assist/report");
      give(report(1));
      await answered;
      await page.waitForTimeout(500);
      await expect(feedback(page)).toBeHidden();
      await expect(status(page)).toHaveText("");
      expect(sent.returns).toEqual([]);
    });
  }

  test("a check refused after the return is filed does not say that nothing was filed", async ({ page }) => {
    const { give, answer } = laterAnswer();
    const sent = await serve(page, { answerCheck: () => answer });
    await openFilledForm(page);
    await page.check("#declaration");
    await checkAndStopWaiting(page, sent);
    await submit(page).click();
    await expectFiled(page);
    const answered = page.waitForResponse("**/assist/report");
    give(REFUSED_CHECK);
    await answered;
    await page.waitForTimeout(500);
    await expect(page.locator("main")).not.toContainText("Nothing was filed");
    expect(sent.returns).toHaveLength(1);
  });

  test("a check refused after a return with no known answer leaves the line that HMRC may have it", async ({ page }) => {
    const { give, answer } = laterAnswer();
    const sent = await serve(page, {
      answerCheck: () => answer,
      answerReturn: async () => ({ status: 502, json: { message: "Bad gateway" } }),
    });
    await openFilledForm(page);
    await page.check("#declaration");
    await checkAndStopWaiting(page, sent);
    await submit(page).click();
    const detail = page.locator("#failureDetail");
    await expect(detail).toContainText("Submit does not know yet whether HMRC has the return.", { timeout: 30_000 });
    const answered = page.waitForResponse("**/assist/report");
    give(REFUSED_CHECK);
    await answered;
    await page.waitForTimeout(500);
    await expect(detail).toContainText("Submit does not know yet whether HMRC has the return.");
    await expect(page.locator("main")).not.toContainText("Nothing was filed");
    expect(sent.returns).toHaveLength(1);
  });

  test("Submit comes back after a pause that began while the open periods were read again", async ({ page }) => {
    const sent = await serve(page);
    await openFilledForm(page);
    const { give, answer } = laterAnswer();
    await page.route("**/api/v1/hmrc/vat/obligation*", async (route) => {
      await answer;
      await route.fallback();
    });
    await page.fill("#vatNumber", VAT_NUMBER.slice(0, -1));
    await page.fill("#vatNumber", VAT_NUMBER);
    await expect(submit(page)).toBeDisabled();
    await check(page).click();
    await expect(feedback(page)).toBeVisible();
    give();
    await expect(page.locator("#submitOffReason")).toHaveText("");
    await page.locator("#hmrcAssistHoldStop").click();
    await expect(submit(page)).toBeEnabled();
    await page.check("#declaration");
    await submit(page).click();
    await expectFiled(page);
    expect(sent.returns).toHaveLength(1);
    expect(sent.returns[0]).toMatchObject({ vatNumber: VAT_NUMBER });
  });

  test("no check asks about another VAT number with the first number's period", async ({ page }) => {
    const sent = await serve(page);
    await openFilledForm(page);
    const { give, answer } = laterAnswer();
    await page.route("**/api/v1/hmrc/vat/obligation*", async (route) => {
      await answer;
      await route.fulfill({ json: { obligations: OPEN_PERIODS.map((period) => ({ ...period, periodKey: `B${period.periodKey}` })) } });
    });
    await page.fill("#vatNumber", "987654321");
    await expect(submit(page)).toBeDisabled();
    await expect(check(page)).toBeHidden();
    give();
    await check(page).click();
    await expect(feedback(page)).toBeVisible();
    expect(sent.checks).toHaveLength(1);
    expect(sent.checks[0]).toMatchObject({ vrn: "987654321", periodKey: "B26A3" });
  });
});

test.describe("The feedback of HMRC Assist and the figures in the form", () => {
  test("goes when a file that fills nothing empties the boxes", async ({ page }) => {
    await serve(page);
    await openFilledForm(page);
    await check(page).click();
    await expect(feedback(page)).toBeVisible();
    await page.locator("#booksImportFile").setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    await expect(page.locator("#vatDueSales")).toHaveValue("", { timeout: 30_000 });
    await expect(feedback(page)).toBeHidden();
  });

  test("goes from the form that comes back after the return is filed", async ({ page }) => {
    const sent = await serve(page);
    await openFilledForm(page);
    await page.check("#declaration");
    await check(page).click();
    await expect(feedback(page)).toBeVisible();
    await page.locator("#hmrcAssistHoldStop").click();
    await submit(page).click();
    await expectFiled(page);
    await page.locator("#toggleFormBtn").click();
    await expect(page.locator("#vatDueSales")).toHaveValue("");
    await expect(feedback(page)).toBeHidden();
    expect(sent.returns).toHaveLength(1);
  });

  test("a check that HMRC refuses says so, files nothing, and the return still goes on a press", async ({ page }) => {
    const sent = await serve(page, { answerCheck: async () => REFUSED_CHECK });
    await openFilledForm(page);
    await check(page).click();
    await expect(status(page)).toHaveText("HMRC Assist feedback is unavailable at the moment. You can still submit your return.");
    await expect(page.locator("#failureDetail")).toContainText("HMRC Assist reads the figures and files nothing.");
    expect(sent.returns).toEqual([]);
    await page.check("#declaration");
    await submit(page).click();
    await expectFiled(page);
    await expect(page.locator("#failureDetail")).toHaveCount(0);
    expect(sent.returns).toHaveLength(1);
  });
});
