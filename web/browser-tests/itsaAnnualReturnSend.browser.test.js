// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaAnnualReturnSend.browser.test.js
// The annual submissions and the foreign property periods around HMRC's sign-in: a request that waited goes to HMRC
// once, a send that fails leaves the person's figures in the form, and an answer stays with the year it was asked for.

import { test, expect } from "@playwright/test";
import { fillFromForeignBook, posting } from "./foreignPropertyBooks.js";
import { HMRC_SCOPE } from "./itsaSentRequests.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const GRANT_ID = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f";
const PASS = { bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 };
const NOTHING_SENT = "Nothing was sent to HMRC.";
const NOT_FOUND = {
  status: 404,
  json: { message: "Not found", hmrcResponseCode: 404, responseBody: { code: "MATCHING_RESOURCE_NOT_FOUND", message: "Not found" } },
};
const HELD_PERIOD = { fromDate: "2025-04-06", toDate: "2025-07-05", foreignProperty: [] };
const heldPeriodOf = (rent) => ({
  ...HELD_PERIOD,
  foreignProperty: [{ countryCode: "FRA", income: { rentIncome: { rentAmount: rent } }, expenses: {} }],
});
const RENTS = { lines: [posting("foreign-property-rents-and-other-receipts", 1000, "NICE")] };

const ANNUAL_VIEW = {
  loadButton: "#loadBtn",
  sendButton: "#saveBtn",
  form: "#annualEditForm",
  results: "#annualSubmissionResults",
  load: async (page) => {
    await page.locator("#loadBtn").click();
    await expect(page.locator("#annualEditForm")).toBeVisible();
  },
};

const PAGES = [
  {
    name: "annualSubmission",
    api: "self-employment/annual",
    ...ANNUAL_VIEW,
    fill: async (page) => {
      await page.check("#allowanceTypeTrading");
      await page.fill("#tradingIncomeAllowance", "300");
    },
    figure: ["#tradingIncomeAllowance", "300"],
  },
  {
    name: "ukPropertyAnnualSubmission",
    api: "uk-property/annual",
    ...ANNUAL_VIEW,
    fill: async (page) => {
      await page.check("#allowanceTypePropertyIncome");
      await page.fill("#propertyIncomeAllowance", "300");
    },
    figure: ["#propertyIncomeAllowance", "300"],
  },
  {
    name: "foreignPropertyAnnualSubmission",
    api: "foreign-property/annual",
    ...ANNUAL_VIEW,
    fill: async (page) => {
      await page.locator("#fa-add").click();
      await page.selectOption("#fa-1-country", "FRA");
      await page.fill("#fa-1-balancingCharge", "300");
    },
    figure: ["#fa-1-balancingCharge", "300"],
  },
  {
    name: "foreignPropertyPeriod",
    api: "foreign-property/period",
    loadButton: "#loadCurrentTotalBtn",
    sendButton: "#submitBtn",
    form: "#foreignPropertyPeriodForm",
    results: "#foreignPropertyPeriodResults",
    load: async (page) => {
      await page.fill("#fromDate", "2025-04-06");
      await page.fill("#toDate", "2025-07-05");
    },
    fill: (page) => fillFromForeignBook(page, RENTS),
    figure: ["#fp-1-rentAmount", "£1,000.00"],
    rents: true,
  },
  {
    name: "foreignPropertyPeriodAmend",
    api: "foreign-property/period",
    loadButton: "#loadBtn",
    sendButton: "#submitBtn",
    form: "#periodAmendForm",
    results: "#periodAmendResults",
    load: async (page) => {
      await page.locator("#loadBtn").click();
      await expect(page.locator("#recordsSourceLine")).toBeVisible();
    },
    fill: (page) => fillFromForeignBook(page, RENTS),
    figure: ["#fp-1-rentAmount", "£1,000.00"],
    rents: true,
  },
];

function heldBack() {
  let release;
  const released = new Promise((resolve) => (release = resolve));
  return { released, release };
}

// The site with HMRC's answers set by the test: read and write each answer the route themselves.
async function serve(page, { api, rents }, { read, write } = {}) {
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles: [PASS] };
      if (url.pathname === "/api/v1/hmrc/token") return { hmrcGrantId: GRANT_ID, scope: HMRC_SCOPE };
      return undefined;
    },
  });
  await page.addInitScript(() => (window.RTCPeerConnection = undefined));
  await page.route("https://api.ipify.org/**", (route) => route.fulfill({ json: { ip: "203.0.113.7" } }));
  const calls = { reads: [], writes: [] };
  await page.route("**/api/v1/hmrc/itsa/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith("foreign-property/details")) return route.fulfill({ json: { foreignPropertyDetails: [] } });
    if (!url.pathname.endsWith(api)) return route.fulfill(NOT_FOUND);
    if (request.method() === "GET") {
      calls.reads.push(url.searchParams.get("taxYear"));
      if (read) return read(route, url.searchParams.get("taxYear"));
      return route.fulfill(rents ? { json: HELD_PERIOD } : NOT_FOUND);
    }
    calls.writes.push(request.postDataJSON());
    if (write) return write(route);
    return route.fulfill({ json: { receiptId: "2026-12-26T10:00:00.000Z-receipt" } });
  });
  return calls;
}

async function openPage(page, { name }, { permitted = true } = {}) {
  await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
  await page.evaluate(
    ([grantId, scope]) => {
      localStorage.setItem("consent.analytics", "declined");
      if (!grantId) return;
      sessionStorage.setItem("hmrcGrantId", grantId);
      sessionStorage.setItem("hmrcTokenScope", scope);
    },
    [permitted ? GRANT_ID : null, HMRC_SCOPE],
  );
  await page.goto(`${SITE_ORIGIN}/hmrc/itsa/${name}.html`, { waitUntil: "load" });
  await page.fill("#nino", "QQ123456C");
  await page.fill("#businessId", "XAIS12345678901");
  await page.selectOption("#taxYear", "2025-26");
}

async function comeBackFromHmrc(page, { name }) {
  await page.waitForURL(/\/oauth\/authorize/);
  const state = new URL(page.url()).searchParams.get("state");
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-1", state })}`);
  await page.waitForURL(`**/hmrc/itsa/${name}.html`);
}

// The person files from the check page, the permission has gone, and they sign in to HMRC again.
async function sendThroughSignIn(page, sending) {
  await openPage(page, sending);
  await sending.load(page);
  await sending.fill(page);
  await page.locator(sending.sendButton).click();
  await page.locator("#itsaCheckConfirmation").check();
  await page.evaluate(() => {
    sessionStorage.removeItem("hmrcGrantId");
    sessionStorage.removeItem("hmrcTokenScope");
  });
  await page.locator("#itsaCheckFileBtn").click();
  await comeBackFromHmrc(page, sending);
}

// A button that is hidden or disabled takes no press.
const takesPress = async (button) => (await button.isVisible()) && (await button.isEnabled());

async function expectFiguresInForm(page, { form, figure, rents }) {
  await expect(page.locator(form)).toBeVisible();
  await expect(page.locator(figure[0])).toHaveValue(figure[1]);
  if (rents) await expect(page.locator("#recordsSourceLine")).toContainText("marlow.json");
}

for (const sending of PAGES) {
  test.describe(sending.name, () => {
    test("while a send goes on the return from HMRC, no other request can start", async ({ page }) => {
      const answer = heldBack();
      const { reads, writes } = await serve(page, sending, {
        write: async (route) => {
          await answer.released;
          await route.fulfill({ json: { receiptId: "2026-12-26T10:00:00.000Z-receipt" } });
        },
      });
      await sendThroughSignIn(page, sending);
      await expect.poll(() => writes.length).toBe(1);
      const readsBefore = reads.length;
      expect(await takesPress(page.locator(sending.sendButton))).toBe(false);
      expect(await takesPress(page.locator(sending.loadButton))).toBe(false);
      answer.release();
      await expect(page.locator(sending.results)).toBeVisible();
      await expect(page.locator(sending.form)).toBeHidden();
      expect(writes).toHaveLength(1);
      expect(reads).toHaveLength(readsBefore);
    });

    test("while a read goes on the return from HMRC, no other request can start", async ({ page }) => {
      const answer = heldBack();
      const { reads } = await serve(page, sending, {
        read: async (route) => {
          await answer.released;
          await route.fulfill(sending.rents ? { json: HELD_PERIOD } : NOT_FOUND);
        },
      });
      await openPage(page, sending, { permitted: false });
      await page.locator(sending.loadButton).click();
      await comeBackFromHmrc(page, sending);
      await expect.poll(() => reads.length).toBe(1);
      expect(await takesPress(page.locator(sending.loadButton))).toBe(false);
      expect(await takesPress(page.locator(sending.sendButton))).toBe(false);
      answer.release();
      await expect(page.locator(sending.form)).toBeVisible();
      await expect(page.locator(sending.sendButton)).toBeEnabled();
      expect(reads).toHaveLength(1);
    });

    test("a second press of the read button asks for nothing, and the answer stays with its own year", async ({ page }) => {
      const answer = heldBack();
      const { reads } = await serve(page, sending, {
        read: async (route, taxYear) => {
          if (taxYear === "2025-26") await answer.released;
          await route.fulfill(sending.rents ? { json: heldPeriodOf(taxYear === "2025-26" ? 2525 : 2626) } : NOT_FOUND);
        },
      });
      await openPage(page, sending);
      await page.locator(sending.loadButton).click();
      await expect.poll(() => reads.length).toBe(1);
      // The person changes the year and presses again, where the page still lets them.
      const takesYear = await page.locator("#taxYear").evaluate((field) => !field.closest("[inert]"));
      if (takesYear) await page.selectOption("#taxYear", "2026-27");
      if (await takesPress(page.locator(sending.loadButton))) await page.locator(sending.loadButton).click();
      await page.waitForTimeout(500);
      answer.release();
      await expect(page.locator("#loadingSpinner")).toBeHidden();
      await expect(page.locator(sending.form)).toBeVisible();
      expect(reads).toEqual(["2025-26"]);
      expect(await page.locator(sending.form).evaluate((form) => form.inert)).toBe(false);
      if (sending.rents) {
        await expect(page.locator("#fp-1-rentAmount")).toHaveValue("£2,525.00");
        await expect(page.locator("#taxYear")).toHaveValue("2025-26");
      }
    });

    test("a read that fails gives the read button back", async ({ page }) => {
      await serve(page, sending, { read: (route) => route.fulfill({ status: 500, json: { message: "HMRC is not available" } }) });
      await openPage(page, sending);
      await page.locator(sending.loadButton).click();
      await expect(page.locator("#statusMessagesContainer")).toContainText("Failed");
      await expect(page.locator(sending.loadButton)).toBeVisible();
      await expect(page.locator(sending.loadButton)).toBeEnabled();
      await page.locator("#taxYear").click();
    });

    test("a send that fails on the return from HMRC leaves the figures in the form", async ({ page }) => {
      const { writes } = await serve(page, sending, {
        write: (route) => route.fulfill({ status: 500, json: { message: "HMRC is not available" } }),
      });
      await sendThroughSignIn(page, sending);
      await expect(page.locator("#failureDetail")).toBeVisible();
      await expectFiguresInForm(page, sending);
      await expect(page.locator(sending.sendButton)).toBeEnabled();
      expect(writes).toHaveLength(1);
    });

    test("a reload during the send on the return from HMRC sends nothing more and does not say that nothing was sent", async ({ page }) => {
      const { writes } = await serve(page, sending, { write: () => {} });
      await sendThroughSignIn(page, sending);
      await expect.poll(() => writes.length).toBe(1);
      await page.reload({ waitUntil: "load" });
      await expect(page.locator("#statusMessagesContainer")).toContainText("Submit does not know yet whether HMRC has this.");
      await page.waitForLoadState("networkidle");
      await expect(page.locator("#statusMessagesContainer")).not.toContainText(NOTHING_SENT);
      expect(writes).toHaveLength(1);
    });

    test("a reload after a read and a send that both ended does not say that nothing was sent", async ({ page }) => {
      const { writes } = await serve(page, sending);
      await openPage(page, sending, { permitted: false });
      await page.locator(sending.loadButton).click();
      await comeBackFromHmrc(page, sending);
      await expect(page.locator(sending.sendButton)).toBeVisible();
      if (sending.name === "foreignPropertyPeriod") await sending.load(page);
      await sending.fill(page);
      await page.locator(sending.sendButton).click();
      await page.locator("#itsaCheckConfirmation").check();
      await page.locator("#itsaCheckFileBtn").click();
      await expect(page.locator(sending.results)).toBeVisible();
      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator("#statusMessagesContainer")).not.toContainText(NOTHING_SENT);
      expect(writes).toHaveLength(1);
    });
  });
}
