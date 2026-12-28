// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaAdjustmentsReturnSend.browser.test.js
// The year-end adjustments and the losses and claims on the return from HMRC's sign-in: nothing else can be sent
// while the request that waited is on its way, and a request that fails gives the form back as the person left it.

import { test, expect } from "@playwright/test";
import { HMRC_SCOPE } from "./itsaSentRequests.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const PASS = { bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 };
const GRANT_ID = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f";
const NOTHING_SENT = "Nothing was sent to HMRC.";
const NO_ANSWER = { status: 500, json: { message: "HMRC is not available" } };
const HMRC_SAYS_NO = {
  status: 400,
  json: { message: "refused", error: { hmrcResponseCode: 400, responseBody: { code: "RULE_X", message: "HMRC says no" } } },
};
const ITSA_API = "/api/v1/hmrc/itsa/";
const FIRST = { nino: "QQ123456C", businessId: "XAIS12345678901", taxYear: "2024-25" };
const SECOND = { nino: "AB654321A", businessId: "XAIS12345678902", taxYear: "2023-24" };

function heldBack() {
  let release;
  const released = new Promise((resolve) => (release = resolve));
  return { released, release };
}

// The site, where answer(call) gives HMRC's answer to each call, {method, path, search, body}, now or later.
// Answers the calls as they arrive, each once: a poll for an answer is not a new call.
async function serve(page, answer) {
  const site = { calls: [], bundles: [PASS] };
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles: site.bundles };
      if (url.pathname === "/api/v1/hmrc/token") return { hmrcGrantId: GRANT_ID, scope: HMRC_SCOPE };
      return undefined;
    },
  });
  await page.addInitScript(() => (window.RTCPeerConnection = undefined));
  await page.route("https://api.ipify.org/**", (route) => route.fulfill({ json: { ip: "203.0.113.7" } }));
  await page.route(`**${ITSA_API}**`, async (route) => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    const call = {
      method: request.method(),
      path: pathname.slice(ITSA_API.length),
      search: Object.fromEntries(searchParams),
      body: request.postDataJSON(),
    };
    if (request.headers()["x-initial-request"] !== "false") site.calls.push(call);
    await route.fulfill((await answer(call)) ?? { json: {} });
  });
  return site;
}

async function openPage(page, pageName, { permitted = true } = {}) {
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

const withdrawPermission = (page) =>
  page.evaluate(() => {
    sessionStorage.removeItem("hmrcGrantId");
    sessionStorage.removeItem("hmrcTokenScope");
  });

async function comeBackFromHmrc(page, pageName) {
  await page.waitForURL(/\/oauth\/authorize/);
  const state = new URL(page.url()).searchParams.get("state");
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-1", state })}`);
  await page.waitForURL(`**/hmrc/itsa/${pageName}.html`);
}

async function fillBusiness(page, { nino, businessId, taxYear }) {
  await page.fill("#nino", nino);
  await page.fill("#businessId", businessId);
  await page.selectOption("#taxYear", taxYear);
}

const status = (page) => page.locator("#statusMessagesContainer");

const ADJUSTMENT_PAGES = [
  { pageName: "adjustments", kind: "self-employment", summary: { income: { turnover: 5000 }, netProfit: 5000 } },
  { pageName: "ukPropertyAdjustments", kind: "uk-property", summary: { income: { totalRentsReceived: 5000 }, netProfit: 5000 } },
  {
    pageName: "foreignPropertyAdjustments",
    kind: "foreign-property",
    summary: { countryLevelDetail: [{ countryCode: "ESP", income: { totalRentsReceived: 5000 } }] },
  },
];

for (const { pageName, kind, summary } of ADJUSTMENT_PAGES) {
  test.describe(`${pageName}, back from HMRC's sign-in`, () => {
    const TRIGGER = "bsas/trigger";
    const ADJUST = `bsas/${kind}/adjust`;
    const sentTo = (site, path) => site.calls.filter((call) => call.path === path);

    // The site with an answer of the test's own for one path.
    const serveSummary = (page, answers = {}) =>
      serve(page, async (call) => {
        if (answers[call.path]) return answers[call.path]();
        if (call.path === TRIGGER) return { json: { calculationId: "717f3a7a-db8e-11e9-8a34-2a2ae2dbcce4" } };
        if (call.path === `bsas/${kind}`) return { json: { adjustableSummaryCalculation: summary } };
        return undefined;
      });

    async function requestSummary(page) {
      await fillBusiness(page, FIRST);
      await page.fill("#accountingPeriodStartDate", "2024-04-06");
      await page.fill("#accountingPeriodEndDate", "2025-04-05");
      await page.locator("#triggerBtn").click();
    }

    // The person confirms the summary as it stands, and the permission has gone when they press File.
    async function confirmWithNoPermission(page) {
      await openPage(page, pageName);
      await requestSummary(page);
      await expect(page.locator("#summaryContainer")).toBeVisible({ timeout: 20_000 });
      await page.locator("#zeroAdjustmentsBtn").click();
      await page.locator("#itsaCheckConfirmation").check();
      await withdrawPermission(page);
      await page.locator("#itsaCheckFileBtn").click();
    }

    test("while the summary is asked for, no other one can be", async ({ page }) => {
      const answer = heldBack();
      const site = await serveSummary(page, {
        [TRIGGER]: async () => {
          await answer.released;
          return { json: { calculationId: "717f3a7a-db8e-11e9-8a34-2a2ae2dbcce4" } };
        },
      });
      await openPage(page, pageName, { permitted: false });
      await requestSummary(page);
      await comeBackFromHmrc(page, pageName);
      await expect.poll(() => sentTo(site, TRIGGER).length).toBe(1);
      await expect(page.locator("#triggerForm")).toBeHidden();
      answer.release();
      await expect(page.locator("#summaryContainer")).toBeVisible({ timeout: 20_000 });
      expect(sentTo(site, TRIGGER)).toHaveLength(1);
    });

    test("a request for the summary that fails gives the form back with its dates", async ({ page }) => {
      await serveSummary(page, { [TRIGGER]: () => NO_ANSWER });
      await openPage(page, pageName, { permitted: false });
      await requestSummary(page);
      await comeBackFromHmrc(page, pageName);
      await expect(page.locator("#failureDetail")).toBeVisible();
      await expect(page.locator("#triggerForm")).toBeVisible();
      await expect(page.locator("#businessId")).toHaveValue(FIRST.businessId);
      await expect(page.locator("#taxYear")).toHaveValue(FIRST.taxYear);
      await expect(page.locator("#accountingPeriodStartDate")).toHaveValue("2024-04-06");
      await expect(page.locator("#accountingPeriodEndDate")).toHaveValue("2025-04-05");
    });

    test("a pass that ended during the sign-in gives the form back with its dates", async ({ page }) => {
      const site = await serveSummary(page);
      await openPage(page, pageName, { permitted: false });
      await requestSummary(page);
      await page.waitForURL(/\/oauth\/authorize/);
      site.bundles = [];
      await comeBackFromHmrc(page, pageName);
      await expect(status(page)).toContainText("You need a pass for this");
      await expect(page.locator("#triggerForm")).toBeVisible();
      await expect(page.locator("#accountingPeriodStartDate")).toHaveValue("2024-04-06");
      expect(sentTo(site, TRIGGER)).toEqual([]);
    });

    test("while the adjustment goes, nothing else can be sent", async ({ page }) => {
      const answer = heldBack();
      const site = await serveSummary(page, {
        [ADJUST]: async () => {
          await answer.released;
          return { json: {} };
        },
      });
      await confirmWithNoPermission(page);
      await comeBackFromHmrc(page, pageName);
      await expect.poll(() => sentTo(site, ADJUST).length).toBe(1);
      await expect(page.locator("#summaryContainer")).toBeHidden();
      await expect(page.locator("#triggerForm")).toBeHidden();
      answer.release();
      await expect(page.locator("#adjustmentResults")).toBeVisible();
      await expect(page.locator("#summaryContainer")).toBeHidden();
      expect(sentTo(site, ADJUST)).toHaveLength(1);
    });

    test("an adjustment that fails gives the summary back, and can be sent again", async ({ page }) => {
      const site = await serveSummary(page, { [ADJUST]: () => NO_ANSWER });
      await confirmWithNoPermission(page);
      await comeBackFromHmrc(page, pageName);
      await expect(page.locator("#failureDetail")).toBeVisible();
      await expect(page.locator("#summaryContainer")).toBeVisible();
      await expect(page.locator("#triggerForm")).toBeHidden();
      await expect(page.locator("#summaryDetails")).not.toBeEmpty();
      await page.locator("#zeroAdjustmentsBtn").click();
      await expect(page.locator("#itsaCheckHeading")).toBeVisible();
      expect(sentTo(site, ADJUST)).toHaveLength(1);
    });
  });
}

test.describe("lossesAndClaims around HMRC's sign-in", () => {
  const PAGE = "lossesAndClaims";
  const API = "losses-and-claims";
  const heldFor = ({ businessId }) => ({ losses: { broughtForwardLosses: businessId === FIRST.businessId ? 111 : 222 }, claims: {} });
  const saves = (site) => site.calls.filter(({ method }) => method === "PUT");
  const loads = (site) => site.calls.filter(({ method, path }) => method === "GET" && path === API);

  const serveLosses = (page, { load, save } = {}) =>
    serve(page, async (call) => {
      if (call.path !== API) return undefined;
      if (call.method === "PUT") return save?.(call);
      return load ? load(call) : { json: heldFor(call.search) };
    });

  async function load(page, business) {
    await fillBusiness(page, business);
    await page.locator("#loadBtn").click();
  }

  async function saveWithNoPermission(page) {
    await openPage(page, PAGE);
    await load(page, FIRST);
    await expect(page.locator("#lossesEditForm")).toBeVisible();
    await page.fill("#broughtForwardLosses", "450");
    await page.fill("#currentYearLosses", "1500");
    await withdrawPermission(page);
    await page.locator("#saveBtn").click();
  }

  test("a second press of Load cannot put another business under the figures", async ({ page }) => {
    const late = heldBack();
    const site = await serveLosses(page, {
      load: async ({ search }) => {
        if (search.businessId === SECOND.businessId) await late.released;
        return { json: heldFor(search) };
      },
    });
    await openPage(page, PAGE);
    await load(page, SECOND);
    await expect.poll(() => loads(site).length).toBe(1);
    await fillBusiness(page, FIRST);
    await page.locator("#itsaLossesLoadForm").evaluate((form) => form.requestSubmit());
    await expect(page.locator("#loadBtn")).toBeDisabled();
    late.release();
    await expect(page.locator("#lossesEditForm")).toBeVisible();
    await expect(page.locator("#broughtForwardLosses")).toHaveValue("222");
    await page.locator("#saveBtn").click();
    await expect(page.locator("#lossesResults")).toBeVisible();
    expect(loads(site)).toHaveLength(1);
    expect(saves(site).map(({ body }) => body)).toEqual([expect.objectContaining(SECOND)]);
  });

  test("while a load goes on the return, no other load can start", async ({ page }) => {
    const answer = heldBack();
    const site = await serveLosses(page, {
      load: async ({ search }) => {
        await answer.released;
        return { json: heldFor(search) };
      },
    });
    await openPage(page, PAGE, { permitted: false });
    await load(page, FIRST);
    await comeBackFromHmrc(page, PAGE);
    await expect.poll(() => loads(site).length).toBe(1);
    await expect(page.locator("#loadCriteriaForm")).toBeHidden();
    answer.release();
    await expect(page.locator("#lossesEditForm")).toBeVisible();
  });

  test("while a save goes on the return, no load and no other save can start", async ({ page }) => {
    const answer = heldBack();
    const site = await serveLosses(page, {
      save: async () => {
        await answer.released;
        return { json: {} };
      },
    });
    await saveWithNoPermission(page);
    await comeBackFromHmrc(page, PAGE);
    await expect.poll(() => saves(site).length).toBe(1);
    await expect(page.locator("#loadCriteriaForm")).toBeHidden();
    await expect(page.locator("#lossesEditForm")).toBeHidden();
    answer.release();
    await expect(page.locator("#lossesResults")).toBeVisible();
    await expect(page.locator("#lossesEditForm")).toBeHidden();
    expect(saves(site)).toHaveLength(1);
  });

  for (const [ending, prepare, told] of [
    [
      "HMRC refuses",
      () => {},
      async (page) => {
        await expect(page.locator("#failureDetail")).toContainText("Your figures are still in the form.");
        await expect(page.locator("#failureDetail")).not.toContainText("were not kept");
      },
    ],
    ["the pass has ended for", (site) => (site.bundles = []), (page) => expect(status(page)).toContainText("You need a pass for this")],
  ]) {
    test(`a save that ${ending} on the return leaves the person's figures in the form`, async ({ page }) => {
      const site = await serveLosses(page, { save: () => HMRC_SAYS_NO });
      await saveWithNoPermission(page);
      await page.waitForURL(/\/oauth\/authorize/);
      prepare(site);
      await comeBackFromHmrc(page, PAGE);
      await told(page);
      await expect(page.locator("#lossesEditForm")).toBeVisible();
      await expect(page.locator("#loadCriteriaForm")).toBeHidden();
      await expect(page.locator("#broughtForwardLosses")).toHaveValue("450");
      await expect(page.locator("#currentYearLosses")).toHaveValue("1500");
    });
  }

  test("a load that fails on the return keeps the kind of business and the tick", async ({ page }) => {
    await serveLosses(page, { load: () => NO_ANSWER });
    await openPage(page, PAGE, { permitted: false });
    await page.selectOption("#typeOfBusiness", "uk-property");
    await page.locator("#suspendTemporalValidations").evaluate((box) => (box.checked = true));
    await load(page, FIRST);
    await comeBackFromHmrc(page, PAGE);
    await expect(status(page)).toContainText("HMRC is not available");
    await expect(page.locator("#loadCriteriaForm")).toBeVisible();
    await expect(page.locator("#businessId")).toHaveValue(FIRST.businessId);
    await expect(page.locator("#typeOfBusiness")).toHaveValue("uk-property");
    await expect(page.locator("#suspendTemporalValidations")).toBeChecked();
  });

  test("a reload while a load is on its way does not say that nothing was sent", async ({ page }) => {
    const site = await serveLosses(page, { load: () => new Promise(() => {}) });
    await openPage(page, PAGE, { permitted: false });
    await load(page, FIRST);
    await comeBackFromHmrc(page, PAGE);
    await expect.poll(() => loads(site).length).toBe(1);
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#loadCriteriaForm")).toBeVisible();
    await expect(page.locator("#businessId")).toHaveValue(FIRST.businessId);
    await expect(status(page)).not.toContainText(NOTHING_SENT);
    expect(loads(site)).toHaveLength(1);
  });
});
