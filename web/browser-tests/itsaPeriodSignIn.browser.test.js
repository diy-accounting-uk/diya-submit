// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaPeriodSignIn.browser.test.js
// The quarterly updates and their amendments around HMRC's sign-in: an update goes to HMRC once, a failure leaves the
// person's figures in the form, and a total that HMRC sends late does not go under another year.

import fs from "fs";
import path from "path";
import { test, expect } from "@playwright/test";
import { loadDiyaGlData } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-loader.js";
import { writeBookJson } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { HMRC_SCOPE } from "./itsaSentRequests.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";
import { fileFromCheckPage, fillFromLandlordBook, loadBook } from "./ukPropertyBooks.js";

const GRANT_ID = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f";
const PASS = { bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 };
const NOTHING_SENT = "Nothing was sent to HMRC.";
const REFUSED = {
  status: 400,
  json: { message: "refused", error: { hmrcResponseCode: 400, responseBody: { code: "RULE_X", message: "HMRC says no" } } },
};
const SCREENSHOT_DIR = "target/screenshots/period-sign-in";

function sellersBook() {
  const { book, lines } = loadDiyaGlData(path.join(process.cwd(), "mcp/test/fixtures/brickwork-pro-se-vat"));
  return Buffer.from(writeBookJson(book, lines));
}

async function fillSelfEmployment(page) {
  if (await page.locator("#periodStartDate").count()) await page.fill("#periodStartDate", "2025-04-06");
  await page.fill("#periodEndDate", "2025-07-05");
  await loadBook(page, sellersBook(), "brickwork.json");
  await expect(page.locator("[data-records-source]")).toContainText("brickwork.json", { timeout: 60_000 });
  await page.fill("#taxTakenOffTradingIncome", "125.50");
}

async function fillUkProperty(page) {
  await page.fill("#fromDate", "2025-04-06");
  await page.fill("#toDate", "2025-07-05");
  await fillFromLandlordBook(page, {
    figures: { "income.periodAmount": 1000, "expenses.repairsAndMaintenance": 85 },
    day: "2025-05-01",
  });
  await page.fill("#rentARoomAmountClaimed", "60");
}

const SELF_EMPLOYMENT = {
  api: "/api/v1/hmrc/itsa/self-employment/period",
  readKey: "pendingSelfEmploymentLoadTotalRequest",
  fill: fillSelfEmployment,
  figures: ["#turnover", "#taxTakenOffTradingIncome", "#periodEndDate"],
  source: "[data-records-source]",
  sourceName: "brickwork.json",
  total: (amount) => ({ periodIncome: { turnover: amount, taxTakenOffTradingIncome: amount } }),
  totalShown: "#taxTakenOffTradingIncome",
};
const UK_PROPERTY = {
  api: "/api/v1/hmrc/itsa/uk-property/period",
  readKey: "pendingUkPropertyLoadTotalRequest",
  fill: fillUkProperty,
  figures: ["#periodAmount", "#repairsAndMaintenance", "#rentARoomAmountClaimed", "#fromDate", "#toDate"],
  source: "#recordsSourceLine",
  sourceName: "landlord.json",
  total: (amount) => ({ ukProperty: { income: { periodAmount: amount }, expenses: {} } }),
  totalShown: "#periodAmount",
};
const PAGES = [
  {
    ...SELF_EMPLOYMENT,
    pageName: "selfEmploymentPeriod",
    sendKey: "pendingSelfEmploymentPeriodRequest",
    form: "#selfEmploymentPeriodForm",
    results: "#selfEmploymentPeriodResults",
  },
  {
    ...SELF_EMPLOYMENT,
    pageName: "selfEmploymentPeriodAmend",
    sendKey: "pendingSelfEmploymentPeriodAmendRequest",
    form: "#periodAmendForm",
    results: "#periodAmendResults",
  },
  {
    ...UK_PROPERTY,
    pageName: "ukPropertyPeriod",
    sendKey: "pendingUkPropertyPeriodRequest",
    form: "#ukPropertyPeriodForm",
    results: "#ukPropertyPeriodResults",
  },
  {
    ...UK_PROPERTY,
    pageName: "ukPropertyPeriodAmend",
    sendKey: "pendingUkPropertyPeriodAmendRequest",
    form: "#periodAmendForm",
    results: "#periodAmendResults",
  },
];

function heldBack() {
  let release;
  const released = new Promise((resolve) => (release = resolve));
  return { released, release };
}

// The site with HMRC's answers set by the test: read and write each answer the route themselves.
async function serve(page, { api }, { read, write, bundle } = {}) {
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
  if (bundle) await page.route("**/api/v1/bundle", bundle);
  const calls = { sent: [], reads: [] };
  await page.route(
    (url) => url.pathname === api,
    async (route) => {
      const request = route.request();
      if (request.method() === "GET") {
        calls.reads.push(new URL(request.url()).searchParams.get("taxYear"));
        return read ? read(route) : route.fulfill({ status: 404, json: { message: "Not found" } });
      }
      calls.sent.push(request.postDataJSON());
      return write ? write(route) : route.fulfill({ json: { receiptId: "2026-12-26T10:00:00.000Z-receipt" } });
    },
  );
  return calls;
}

async function openPage(page, { pageName }, { permitted = true } = {}) {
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
  await page.goto(`${SITE_ORIGIN}/hmrc/itsa/${pageName}.html`, { waitUntil: "load" });
}

async function identify(page, taxYear = "2025-26") {
  await page.fill("#nino", "QQ123456C");
  await page.fill("#businessId", "XAIS12345678901");
  await page.selectOption("#taxYear", taxYear);
}

async function comeBackFromHmrc(page, { pageName }) {
  await page.waitForURL(/\/oauth\/authorize/);
  const state = new URL(page.url()).searchParams.get("state");
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-1", state })}`);
  await page.waitForURL(`**/hmrc/itsa/${pageName}.html`);
}

// The person checks the figures, and the permission has gone when they press the button.
async function fileWithNoPermission(page, filing) {
  await identify(page);
  await filing.fill(page);
  await page.locator("#submitBtn").click();
  await expect(page.locator("#itsaCheckHeading")).toBeVisible();
  await page.evaluate(() => {
    sessionStorage.removeItem("hmrcGrantId");
    sessionStorage.removeItem("hmrcTokenScope");
  });
  await fileFromCheckPage(page);
}

const status = (page) => page.locator("#statusMessagesContainer");
const valuesOf = (page, ids) => Promise.all(ids.map((id) => page.locator(id).inputValue()));
const kept = (page, keys) => page.evaluate((names) => names.filter((name) => sessionStorage.getItem(name) !== null), keys);
const pressLoad = (page) => page.locator("#loadCurrentTotalBtn").evaluate((button) => button.click());

for (const filing of PAGES) {
  test.describe(filing.pageName, () => {
    test("while the update goes on the return from HMRC, nothing else can be sent, read or cancelled", async ({ page }) => {
      const answer = heldBack();
      const calls = await serve(page, filing, {
        write: async (route) => {
          await answer.released;
          await route.fulfill({ json: { receiptId: "2026-12-26T10:00:00.000Z-receipt" } });
        },
      });
      await openPage(page, filing);
      await fileWithNoPermission(page, filing);
      await comeBackFromHmrc(page, filing);
      await expect.poll(() => calls.sent.length).toBe(1);
      await expect(page.locator(filing.form)).toBeHidden();
      await expect(page.locator("main button:visible:not(#statusMessagesContainer button)")).toHaveCount(0);
      fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${filing.pageName}-sending.png`) });
      answer.release();
      await expect(page.locator(filing.results)).toBeVisible();
      await expect(page.locator(filing.form)).toBeHidden();
      expect(calls.sent).toHaveLength(1);
      await page.locator("#newSearchBtn").click();
      await expect(page.locator("#submitBtn")).toBeVisible();
    });

    test("the form is away before the pass is read, so no press comes before the send", async ({ page }) => {
      const answer = heldBack();
      let isBack = false;
      const calls = await serve(page, filing, {
        bundle: async (route) => {
          if (isBack && page.url().includes(filing.pageName)) await answer.released;
          await route.fulfill({ json: { bundles: [PASS] } });
        },
      });
      await openPage(page, filing);
      await fileWithNoPermission(page, filing);
      await page.waitForURL(/\/oauth\/authorize/);
      isBack = true;
      await comeBackFromHmrc(page, filing);
      await expect(page.locator(filing.form)).toBeHidden();
      expect(calls.sent).toHaveLength(0);
      answer.release();
      await expect(page.locator(filing.results)).toBeVisible();
      expect(calls.sent).toHaveLength(1);
    });

    test("a pass that has ended on the return gives the form back with the figures", async ({ page }) => {
      let bundles = [PASS];
      const calls = await serve(page, filing, { bundle: (route) => route.fulfill({ json: { bundles } }) });
      await openPage(page, filing);
      await fileWithNoPermission(page, filing);
      await page.waitForURL(/\/oauth\/authorize/);
      bundles = [];
      await comeBackFromHmrc(page, filing);
      await expect(status(page)).toContainText("You need a pass for this");
      await expect(page.locator(filing.form)).toBeVisible();
      await expect(page.locator(filing.source)).toContainText(filing.sourceName);
      expect(calls.sent).toEqual([]);
    });

    test("a send that fails on the return leaves every figure in the form, and the next press sends the same", async ({ page }) => {
      const calls = await serve(page, filing, { write: (route) => route.fulfill(REFUSED) });
      await openPage(page, filing);
      await identify(page);
      await filing.fill(page);
      const figures = await valuesOf(page, filing.figures);
      for (const figure of figures) expect(figure).not.toBe("");
      await fileWithNoPermission(page, filing);
      await comeBackFromHmrc(page, filing);
      await expect(page.locator("#failureDetail")).toBeVisible();
      await expect(page.locator(filing.form)).toBeVisible();
      await expect(page.locator(filing.source)).toContainText(filing.sourceName);
      expect(await valuesOf(page, filing.figures)).toEqual(figures);
      expect(await kept(page, [filing.sendKey])).toEqual([]);

      await page.locator("#submitBtn").click();
      await fileFromCheckPage(page);
      await comeBackFromHmrc(page, filing);
      await expect.poll(() => calls.sent.length).toBe(2);
      expect(calls.sent[1]).toEqual(calls.sent[0]);
    });

    test("a reload after an update that went on the return sends nothing, and does not say that nothing was sent", async ({ page }) => {
      const calls = await serve(page, filing);
      await openPage(page, filing);
      await fileWithNoPermission(page, filing);
      await comeBackFromHmrc(page, filing);
      await expect(page.locator(filing.results)).toBeVisible();
      expect(await kept(page, [filing.sendKey, filing.readKey])).toEqual([]);
      await page.reload({ waitUntil: "networkidle" });
      await expect(status(page)).not.toContainText(NOTHING_SENT);
      expect(calls.sent).toHaveLength(1);
    });

    test("a second press of the load button reads nothing, and the total stays under its own year", async ({ page }) => {
      const late = heldBack();
      const calls = await serve(page, filing, {
        read: async (route) => {
          await late.released;
          await route.fulfill({ json: filing.total(700) });
        },
      });
      await openPage(page, filing);
      await identify(page, "2025-26");
      await page.locator("#loadCurrentTotalBtn").click();
      await expect.poll(() => calls.reads).toEqual(["2025-26"]);
      await expect(page.locator(filing.form)).toHaveJSProperty("inert", true);
      await pressLoad(page);
      late.release();
      await expect(page.locator(filing.totalShown)).toHaveValue(/^700/);
      await expect(page.locator(filing.form)).toHaveJSProperty("inert", false);
      await expect(page.locator("#loadCurrentTotalBtn")).toBeFocused();
      expect(calls.reads).toEqual(["2025-26"]);
    });

    test("a total read on the return is kept no longer than the read, and the form waits for it", async ({ page }) => {
      const late = heldBack();
      const calls = await serve(page, filing, {
        read: async (route) => {
          await late.released;
          await route.fulfill({ json: filing.total(700) });
        },
      });
      await openPage(page, filing, { permitted: false });
      await identify(page);
      await page.locator("#loadCurrentTotalBtn").click();
      await comeBackFromHmrc(page, filing);
      await expect.poll(() => calls.reads).toEqual(["2025-26"]);
      await expect(page.locator(filing.form)).toHaveJSProperty("inert", true);
      late.release();
      await expect(page.locator(filing.totalShown)).toHaveValue(/^700/);
      await expect(page.locator(filing.form)).toHaveJSProperty("inert", false);
      await expect.poll(() => kept(page, [filing.sendKey, filing.readKey])).toEqual([]);

      await filing.fill(page);
      await page.locator("#submitBtn").click();
      await fileFromCheckPage(page);
      await expect(page.locator(filing.results)).toBeVisible();
      await page.reload({ waitUntil: "networkidle" });
      await expect(status(page)).not.toContainText(NOTHING_SENT);
      expect(calls.sent).toHaveLength(1);
    });
  });
}
