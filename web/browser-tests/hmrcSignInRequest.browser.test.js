// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/hmrcSignInRequest.browser.test.js
// A request that waits for HMRC's sign-in goes to HMRC on the return from that sign-in, once. A reload, a cancelled
// sign-in, a permission that another page got and a late return take it away, and the page says that nothing was sent.

import { test, expect } from "@playwright/test";
import { HMRC_SCOPE, REQUESTS, YEAR } from "./itsaSentRequests.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const VAT_SCOPE = "write:vat read:vat";
const STATE = "state-of-this-sign-in";
const PASSES = ["day-guest", "resident-pro"].map((bundleId) => ({ bundleId, allocated: true, tokensGranted: 3, tokensRemaining: 3 }));
const NOTHING_SENT = "Nothing was sent to HMRC. Your request waited for the HMRC sign-in, and Submit no longer holds it.";

const VAT_RETURN = {
  vatNumber: "123456789",
  periodStart: "2026-07-01",
  periodEnd: "2026-09-30",
  vatDueSales: 100,
  vatDueAcquisitions: 0,
  totalVatDue: 100,
  vatReclaimedCurrPeriod: 10,
  netVatDue: 90,
  totalValueSalesExVAT: 500,
  totalValuePurchasesExVAT: 50,
  totalValueGoodsSuppliedExVAT: 0,
  totalAcquisitionsExVAT: 0,
  finalised: true,
};

const SENDING_PAGES = [
  ...REQUESTS.map(({ pageName, step, pendingKey, pending, putBack }) => ({
    name: step ? `${pageName} (${step})` : pageName,
    path: `/hmrc/itsa/${pageName}.html`,
    key: pendingKey,
    request: { testScenario: "", runFraudPreventionHeaderValidation: false, ...pending },
    putBack,
    scope: HMRC_SCOPE,
  })),
  { name: "submitVat", path: "/hmrc/vat/submitVat.html", key: "submission_data", request: VAT_RETURN, scope: VAT_SCOPE },
];

const READING_PAGES = [
  ["businessDetails", "pendingBusinessDetailsRequest"],
  ["obligations", "pendingObligationsRequest"],
  ["dashboard", "pendingDashboardBusinessPickerRequest"],
  ["account", "pendingItsaAccountRequest"],
  ["selfEmploymentPeriod", "pendingSelfEmploymentLoadTotalRequest"],
  ["selfEmploymentPeriodView", "pendingSelfEmploymentPeriodViewRequest"],
  ["selfEmploymentPeriods", "pendingSelfEmploymentPeriodsRequest"],
  ["ukPropertyPeriod", "pendingUkPropertyLoadTotalRequest"],
  ["ukPropertyPeriodView", "pendingUkPropertyPeriodViewRequest"],
  ["ukPropertyPeriods", "pendingUkPropertyPeriodsRequest"],
  ["foreignPropertyPeriodView", "pendingForeignPropertyPeriodViewRequest"],
  ["foreignPropertyPeriods", "pendingForeignPropertyPeriodsRequest"],
];

// The site with HMRC's routes answered here. Returns what each page asked HMRC for: the first call of each request.
async function serve(page) {
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles: PASSES };
      if (url.pathname === "/api/v1/hmrc/token") return { hmrcGrantId: "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f", scope: page.grantedScope };
      return undefined;
    },
  });
  const sent = [];
  // With no answer a request stays on its way, so what the page does with an answer is not part of this.
  await page.route(
    (url) => url.pathname.startsWith("/api/v1/hmrc/") && url.pathname !== "/api/v1/hmrc/token",
    (route) => {
      const { pathname } = new URL(route.request().url());
      if (route.request().method() === "GET" && pathname.includes("/vat/")) return route.fulfill({ json: {} });
      sent.push(`${route.request().method()} ${pathname}`);
    },
  );
  return sent;
}

const writesOf = (sent) => sent.filter((request) => !request.startsWith("GET"));

// What the page leaves in the tab when it goes to HMRC's sign-in with a request.
async function leaveForSignIn(page, { key, request, path, scope }) {
  page.grantedScope = scope;
  await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
  await page.evaluate(
    ([kept, waiting, state, activity]) => {
      localStorage.setItem("consent.analytics", "declined");
      sessionStorage.setItem("oauth_state", state);
      sessionStorage.setItem(kept, JSON.stringify(waiting));
      sessionStorage.setItem("hmrcRequestWaiting", JSON.stringify({ key: kept, state }));
      sessionStorage.setItem("currentActivity", activity);
    },
    [key, request, STATE, path],
  );
}

const callback = (query) => `${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams(query)}`;

async function expectTakenAway(page, { key, putBack }, sent) {
  await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
  expect(await page.evaluate((kept) => sessionStorage.getItem(kept), key)).toBeNull();
  if (putBack) {
    await expect(page.locator(putBack[0])).toHaveValue(putBack[1]);
    await expect(page.locator(putBack[0])).toBeVisible();
  }
  await page.waitForLoadState("networkidle");
  expect(sent).toEqual([]);
  await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
}

async function giveGrant(page, scope, finished) {
  await page.evaluate(
    ([granted, record]) => {
      sessionStorage.setItem("hmrcGrantId", "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f");
      sessionStorage.setItem("hmrcTokenScope", granted);
      if (record) {
        const { state, ageMs } = record;
        sessionStorage.setItem("hmrcSignInFinished", JSON.stringify({ state, finishedAt: Date.now() - ageMs }));
      }
    },
    [scope, finished],
  );
}

for (const sending of SENDING_PAGES) {
  test.describe(sending.name, () => {
    test("the return from its own sign-in sends the request once, and a reload sends nothing more", async ({ page }) => {
      const sent = await serve(page);
      await leaveForSignIn(page, sending);
      await page.goto(callback({ code: "code-1", state: STATE }));
      await page.waitForURL(`**${sending.path}`);
      // The amended UK property update first reads what HMRC holds.
      await expect.poll(() => sent.length, { timeout: 15_000 }).toBeGreaterThan(0);
      const isReadFirst = writesOf(sent).length === 0;
      if (!isReadFirst) expect(writesOf(sent)).toHaveLength(1);
      const before = sent.length;
      await page.reload({ waitUntil: "networkidle" });
      expect(sent).toHaveLength(before);
    });

    test("a cancelled sign-in sends nothing", async ({ page }) => {
      const sent = await serve(page);
      await leaveForSignIn(page, sending);
      await page.goto(callback({ error: "access_denied", state: STATE }));
      await page.locator("#navigationBtn").click();
      await page.waitForURL(`**${sending.path}`);
      await expectTakenAway(page, sending, sent);
    });

    test("a permission that another page got sends nothing", async ({ page }) => {
      const sent = await serve(page);
      await leaveForSignIn(page, sending);
      await giveGrant(page, sending.scope, { state: "state-of-another-sign-in", ageMs: 0 });
      await page.goto(`${SITE_ORIGIN}${sending.path}`);
      await expectTakenAway(page, sending, sent);
    });

    test("a reload that finds the request still waiting sends nothing", async ({ page }) => {
      const sent = await serve(page);
      await leaveForSignIn(page, sending);
      await giveGrant(page, sending.scope);
      await page.goto(`${SITE_ORIGIN}${sending.path}`);
      await expectTakenAway(page, sending, sent);
    });
  });
}

test("a return long after the sign-in finished sends nothing", async ({ page }) => {
  const sent = await serve(page);
  const declaration = SENDING_PAGES.find(({ name }) => name === "finalDeclaration");
  await leaveForSignIn(page, declaration);
  await giveGrant(page, declaration.scope, { state: STATE, ageMs: 10 * 60 * 1000 });
  await page.goto(`${SITE_ORIGIN}${declaration.path}`);
  await expectTakenAway(page, declaration, sent);
});

for (const [pageName, key] of READING_PAGES) {
  test(`${pageName}: a permission that another page got asks HMRC for nothing`, async ({ page }) => {
    const sent = await serve(page);
    const request = { ...YEAR, businessId: "XAIS12345678901", submissionId: "4557ecb5-fd32-48cc-81f5-e6acd1099f3c", periodId: "1" };
    const reading = { key, request, path: `/hmrc/itsa/${pageName}.html`, scope: HMRC_SCOPE };
    await leaveForSignIn(page, reading);
    await giveGrant(page, HMRC_SCOPE);
    await page.goto(`${SITE_ORIGIN}${reading.path}`);
    await expectTakenAway(page, reading, sent);
  });
}

test("a press goes to HMRC's sign-in, and its return sends what was pressed", async ({ page }) => {
  const sent = await serve(page);
  page.grantedScope = HMRC_SCOPE;
  await page.goto(`${SITE_ORIGIN}/hmrc/itsa/taxCalculation.html`);
  await page.fill("#nino", YEAR.nino);
  await page.selectOption("#taxYear", YEAR.taxYear);
  await page.selectOption("#calculationType", "in-year");
  await page.locator("#triggerBtn").click();
  await page.waitForURL(/\/oauth\/authorize/);
  const state = new URL(page.url()).searchParams.get("state");
  await page.goto(callback({ code: "code-1", state }));
  await page.waitForURL("**/hmrc/itsa/taxCalculation.html");
  await expect.poll(() => writesOf(sent), { timeout: 15_000 }).toHaveLength(1);
});

test("while HMRC's sign-in opens, the page says so and shows no address", async ({ page }) => {
  await serve(page);
  // Playwright reads nothing from a page that is on its way to another, so the page gives each status as it shows it.
  const shown = [];
  await page.exposeFunction("recordStatus", (text) => shown.push(text));
  await page.addInitScript(() =>
    document.addEventListener("DOMContentLoaded", () => {
      const status = document.getElementById("statusMessagesContainer");
      if (status) new MutationObserver(() => window.recordStatus(status.textContent)).observe(status, { childList: true, subtree: true });
    }),
  );
  await page.goto(`${SITE_ORIGIN}/hmrc/itsa/businessDetails.html`);
  await page.fill("#nino", YEAR.nino);
  await page.locator("#retrieveBtn").click();
  await page.waitForURL(/\/oauth\/authorize/);
  expect(shown.join("\n")).toContain("Opening HMRC's sign-in page...");
  expect(shown.join("\n")).not.toMatch(/https?:|client_id|state=/);
});

test("the browser's Back button from HMRC's sign-in brings back the page with nothing waiting", async ({ page }) => {
  await serve(page);
  const calculation = SENDING_PAGES.find(({ name }) => name === "taxCalculation");
  await page.goto(`${SITE_ORIGIN}${calculation.path}`, { waitUntil: "load" });
  await page.evaluate(
    ([key, request, state]) => {
      window.hmrcScopeCheck.holdForSignIn(key, request, state);
      window.showStatus("Initiating HMRC authentication...", "info");
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    },
    [calculation.key, calculation.request, STATE],
  );
  const status = page.locator("#statusMessagesContainer");
  await expect(status).toContainText(NOTHING_SENT);
  await expect(status).not.toContainText("Initiating HMRC authentication");
  await expect(page.locator("#calculationType")).toHaveValue("in-year");
  expect(await page.evaluate((key) => sessionStorage.getItem(key), calculation.key)).toBeNull();
});
