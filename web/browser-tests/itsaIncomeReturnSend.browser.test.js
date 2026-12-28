// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaIncomeReturnSend.browser.test.js
// The Income Tax pages that send on the return from HMRC's sign-in: a request goes to HMRC once, a failure gives the
// person's figures back, and the figures on the page belong to the year that the next press sends.

import { test, expect } from "@playwright/test";
import { HMRC_SCOPE } from "./itsaSentRequests.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const GRANT_ID = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f";
const PASS = { bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 };
const NOTHING_SENT = "Nothing was sent to HMRC.";
const NINO = "QQ123456C";
const HMRC_FAILED = { status: 500, json: { message: "HMRC is not available" } };

const CIS_HELD = {
  totalDeductionAmount: 100,
  cisDeductions: [
    {
      contractorName: "Hartley Groundworks",
      employerRef: "123/AB56797",
      periodData: [
        {
          deductionFromDate: "2024-05-06",
          deductionToDate: "2024-06-05",
          deductionAmount: 100,
          source: "customer",
          submissionId: "4557ecb5-fd32-48cc-81f5-e6acd1099f3c",
        },
      ],
    },
  ],
};
const PROPERTIES = {
  foreignPropertyDetails: [{ propertyId: "8e8b8450-dc1b-4360-8109-7067337b42cb", propertyName: "Lyon apartment", countryCode: "FRA" }],
};
const CALCULATION = {
  metadata: { calculationId: "f2e1d0c9-b8a7-4655-9433-221100ffeedd", calculationType: "in-year" },
  calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: 1111.11, incomeTax: { totalIncomeTaxDue: 1111.11 } } },
};

// Each page: how the person loads a year and presses the button that sends, what HMRC holds, and what the page shows.
const PAGES = {
  cisDeductions: {
    key: "pendingCisRequest",
    years: ["2024-25", "2023-24"],
    held: (pathname) => (pathname.endsWith("/cis-deductions") ? CIS_HELD : undefined),
    yearShown: "#cisYearHeading",
    form: "#cisYear",
    async fill(page) {
      await page.fill("#contractorName", "Quay Build Ltd");
      await page.fill("#employerRef", "123/AB56797");
      await page.fill("#deduction-1", "120");
      await page.fill("#gross-1", "600");
    },
    figures: { "#contractorName": "Quay Build Ltd", "#employerRef": "123/AB56797", "#deduction-1": "120", "#gross-1": "600" },
    sendButton: "#saveBtn",
    sentShown: "#cisResults",
  },
  income: {
    key: "pendingIncomeRequest",
    years: ["2024-25", "2023-24"],
    held: (pathname) => {
      if (pathname.endsWith("/dividends")) return { ukDividends: 1200 };
      if (pathname.endsWith("/savings-accounts"))
        return { savingsAccounts: [{ savingsAccountId: "SAVKB2UVwUTBQGJ", accountName: "Halifax" }] };
      return undefined;
    },
    yearShown: "#incomeYearHeading",
    form: "#incomeYear",
    async fill(page) {
      await page.fill("#ukDividends", "1300");
      await page.fill("#untaxed-0", "88.40");
      await page.fill("#employerName", "Calder Joinery");
    },
    figures: { "#ukDividends": "1300", "#untaxed-0": "88.40", "#employerName": "Calder Joinery" },
    sendButton: "#saveDividendsBtn",
    sentShown: "#incomeYear",
  },
  reliefs: {
    key: "pendingReliefsAction",
    years: ["2024-25", "2023-24"],
    held: (pathname) => {
      if (pathname.endsWith("/state-benefits"))
        return { stateBenefits: [{ benefitType: "statePension", benefitId: "f1d2e3c4", startDate: "2024-04-06", amount: 5123.4 }] };
      if (pathname.endsWith("/gift-aid")) return { giftAidPayments: { totalAmount: 450 } };
      return undefined;
    },
    yearShown: "#reliefsContext",
    form: "#reliefsSections",
    async fill(page) {
      await page.fill("#pensionRegular", "1200.50");
      await page.fill("#benefit-amount-0", "5200");
      await page.fill("#giftPreviousYear", "25");
    },
    figures: { "#pensionRegular": "1200.50", "#benefit-amount-0": "5200", "#giftPreviousYear": "25" },
    sendButton: "#savePensionBtn",
    sentShown: "#reliefsSections",
  },
  foreignPropertyDetails: {
    key: "pendingForeignPropertyDetailsRequest",
    years: ["2026-27"],
    held: (pathname) => (pathname.endsWith("/foreign-property/details") ? PROPERTIES : undefined),
    yearShown: "#propertiesTaxYear",
    form: "#propertyForm",
    async fill(page) {
      await page.click("#addPropertyBtn");
      await page.fill("#propertyName", "Casa Verde");
      await page.selectOption("#propertyCountry", "ESP");
    },
    figures: { "#propertyName": "Casa Verde", "#propertyCountry": "ESP" },
    sendButton: "#savePropertyBtn",
    sentShown: "#propertiesPanel",
  },
};

function heldBack() {
  let release;
  const released = new Promise((resolve) => (release = resolve));
  return { released, release };
}

// The site with HMRC's answers set by the test. Returns the requests that HMRC gets, each once, with the read that HMRC
// answered last before it: that read's figures are the ones on the page.
async function serve(page, answer = () => undefined) {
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
  const sent = [];
  let lastRead = {};
  await page.route("**/api/v1/hmrc/itsa/**", async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    const method = route.request().method();
    const body = method === "GET" ? {} : route.request().postDataJSON();
    const request = {
      method,
      pathname,
      taxYear: searchParams.get("taxYear") ?? body?.taxYear,
      businessId: searchParams.get("businessId") ?? body?.businessId,
      body,
      lastRead,
    };
    sent.push(request);
    const response = (await answer(request)) ?? { status: 404, json: { message: "Not found" } };
    if (method === "GET" && request.taxYear) lastRead = request;
    await route.fulfill(response);
  });
  return sent;
}

const writesOf = (sent) => sent.filter(({ method }) => method !== "GET");

const permit = (page) =>
  page.evaluate(
    ([grantId, scope]) => {
      sessionStorage.setItem("hmrcGrantId", grantId);
      sessionStorage.setItem("hmrcTokenScope", scope);
    },
    [GRANT_ID, HMRC_SCOPE],
  );

const withdrawPermission = (page) =>
  page.evaluate(() => {
    sessionStorage.removeItem("hmrcGrantId");
    sessionStorage.removeItem("hmrcTokenScope");
  });

async function openPage(page, pageName, { permitted = true } = {}) {
  await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
  await page.evaluate(() => localStorage.setItem("consent.analytics", "declined"));
  if (permitted) await permit(page);
  await page.goto(`${SITE_ORIGIN}/hmrc/itsa/${pageName}.html`, { waitUntil: "load" });
}

async function chooseYear(page, taxYear) {
  await page.fill("#nino", NINO);
  if (await page.locator("#businessId").count()) await page.fill("#businessId", "XAIS12345678901");
  await page.selectOption("#taxYear", taxYear);
}

async function comeBackFromHmrc(page, pageName) {
  await page.waitForURL(/\/oauth\/authorize/);
  const state = new URL(page.url()).searchParams.get("state");
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-1", state })}`);
  await page.waitForURL(`**/hmrc/itsa/${pageName}.html`);
}

// The person fills the year's form, and the permission has gone when they press the button.
async function sendWithNoPermission(page, pageName) {
  const { years, fill, form, sendButton, yearShown } = PAGES[pageName];
  await chooseYear(page, years[0]);
  await page.click("#loadBtn");
  await expect(page.locator(yearShown)).toContainText(years[0]);
  // The button is off until every part of the year is read.
  await expect(page.locator("#loadBtn")).toBeEnabled();
  await fill(page);
  await expect(page.locator(form)).toBeVisible();
  await withdrawPermission(page);
  await page.click(sendButton);
}

const keptRequest = (page, key) => page.evaluate((name) => sessionStorage.getItem(name), key);

for (const [pageName, { key, held, form, figures, sentShown, years, yearShown }] of Object.entries(PAGES)) {
  test.describe(pageName, () => {
    test("nothing can be pressed while a request goes to HMRC on the return, and it goes once", async ({ page }) => {
      const answer = heldBack();
      const sent = await serve(page, async ({ method, pathname }) => {
        if (method === "GET") return held(pathname) && { json: held(pathname) };
        await answer.released;
        return { json: { receiptId: "receipt-1" } };
      });
      await openPage(page, pageName);
      await sendWithNoPermission(page, pageName);
      await comeBackFromHmrc(page, pageName);
      await expect.poll(() => writesOf(sent).length).toBe(1);
      expect(await keptRequest(page, key)).toBeNull();
      await expect(page.locator("#loadBtn")).toBeHidden();
      await expect(page.locator(form)).toBeHidden();
      answer.release();
      await expect(page.locator(sentShown)).toBeVisible();
      expect(writesOf(sent)).toHaveLength(1);
      expect(writesOf(sent)[0].taxYear).toBe(years[0]);
    });

    test("a request that fails on the return gives the person's figures back", async ({ page }) => {
      const sent = await serve(page, ({ method, pathname }) => {
        if (method === "GET") return held(pathname) && { json: held(pathname) };
        return HMRC_FAILED;
      });
      await openPage(page, pageName);
      await sendWithNoPermission(page, pageName);
      await comeBackFromHmrc(page, pageName);
      await expect(page.locator("#failureDetail")).toBeVisible();
      await expect(page.locator(form)).toBeVisible();
      await expect(page.locator(yearShown)).toContainText(years[0]);
      for (const [field, value] of Object.entries(figures)) await expect(page.locator(field)).toHaveValue(value);
      await expect(page.locator("#failureDetail")).toContainText(/still in (the|this) form/);
      await expect(page.locator("#loadCriteriaForm")).toBeHidden();
      expect(writesOf(sent)).toHaveLength(1);
    });

    // HMRC takes foreign property details for one tax year so far; that page's two presses name two businesses, below.
    if (years.length > 1)
      test("the year that the page shows is the year that a press sends, after two presses of the load button", async ({ page }) => {
        const first = heldBack();
        const sent = await serve(page, async ({ method, pathname, taxYear }) => {
          if (method !== "GET") return { json: { receiptId: "receipt-1" } };
          if (taxYear === years[0]) await first.released;
          return held(pathname) && { json: held(pathname) };
        });
        await openPage(page, pageName);
        await chooseYear(page, years[0]);
        await page.click("#loadBtn");
        await expect.poll(() => sent.length).toBeGreaterThan(0);
        if (await page.locator("#newSearchBtn").isVisible()) await page.click("#newSearchBtn");
        await chooseYear(page, years[1]);
        await page.locator("#loadBtn").evaluate((button) => button.click());
        await page.waitForTimeout(500);
        first.release();
        await page.waitForLoadState("networkidle");
        if (!(await page.locator(yearShown).isVisible())) {
          await page.click("#loadBtn");
          await expect(page.locator(yearShown)).toBeVisible();
        }
        await expect(page.locator("#loadBtn")).toBeEnabled();
        const shown = await page.locator(yearShown).textContent();
        await PAGES[pageName].fill(page);
        await page.click(PAGES[pageName].sendButton);
        await expect.poll(() => writesOf(sent).length).toBe(1);
        expect(shown).toContain(writesOf(sent)[0].taxYear);
        expect(writesOf(sent)[0].lastRead.taxYear).toBe(writesOf(sent)[0].taxYear);
      });

    test("a year that cannot be read on the return gives the load form back", async ({ page }) => {
      await serve(page, () => HMRC_FAILED);
      await openPage(page, pageName, { permitted: false });
      await chooseYear(page, years[0]);
      await page.click("#loadBtn");
      await comeBackFromHmrc(page, pageName);
      const status = page.locator(pageName === "reliefs" ? "#pensionOutcome" : "#statusMessagesContainer");
      await expect(status).toContainText(/Could not|Failed/);
      if (pageName !== "reliefs") await expect(page.locator("#loadCriteriaForm")).toBeVisible();
      await expect(page.locator("#nino")).toHaveValue(NINO);
      await expect(page.locator("#taxYear")).toHaveValue(years[0]);
    });

    test("a second year cannot be asked for while the return reads the first", async ({ page }) => {
      const answer = heldBack();
      const sent = await serve(page, async ({ pathname }) => {
        await answer.released;
        return held(pathname) && { json: held(pathname) };
      });
      await openPage(page, pageName, { permitted: false });
      await chooseYear(page, years[0]);
      await page.click("#loadBtn");
      await comeBackFromHmrc(page, pageName);
      await expect.poll(() => sent.length).toBeGreaterThan(0);
      if (await page.locator("#newSearchBtn").isVisible()) {
        await page.click("#newSearchBtn");
        await expect(page.locator("#loadBtn")).toBeDisabled();
        answer.release();
        await expect(page.locator("#loadBtn")).toBeEnabled();
      } else {
        await expect(page.locator("#loadBtn")).toBeHidden();
        answer.release();
        await expect(page.locator(yearShown)).toContainText(years[0]);
      }
    });

    test("a year that is read on the return is not kept, so a reload does not say that nothing was sent", async ({ page }) => {
      const sent = await serve(page, () => new Promise(() => {}));
      await openPage(page, pageName, { permitted: false });
      await chooseYear(page, years[0]);
      await page.click("#loadBtn");
      await comeBackFromHmrc(page, pageName);
      await expect.poll(() => sent.length).toBeGreaterThan(0);
      expect(await keptRequest(page, key)).toBeNull();
      await page.reload({ waitUntil: "load" });
      await expect(page.locator("#nino")).toHaveValue(NINO);
      await expect(page.locator("#statusMessagesContainer")).not.toContainText(NOTHING_SENT);
    });
  });
}

test.describe("cisDeductions", () => {
  async function changeHeldMonths(page) {
    await chooseYear(page, "2024-25");
    await page.click("#loadBtn");
    await page.getByRole("button", { name: "Change your months" }).click();
    await page.fill("#deduction-1", "140");
    await withdrawPermission(page);
  }

  test("a change that fails on the return is still a change of the months that HMRC holds", async ({ page }) => {
    const sent = await serve(page, ({ method }) => (method === "GET" ? { json: CIS_HELD } : HMRC_FAILED));
    await openPage(page, "cisDeductions");
    await changeHeldMonths(page);
    await page.click("#saveBtn");
    await comeBackFromHmrc(page, "cisDeductions");
    await expect(page.locator("#failureDetail")).toBeVisible();
    await expect(page.locator("#cisFormHeading")).toHaveText("Change your deductions from Hartley Groundworks");
    await expect(page.locator("#deduction-1")).toHaveValue("140");
    await expect(page.locator("#cisContractors")).toContainText("Hartley Groundworks");
    await permit(page);
    await page.click("#saveBtn");
    await expect.poll(() => writesOf(sent).length).toBe(2);
    const [first, second] = writesOf(sent);
    expect(second.body).toEqual(first.body);
    expect(second.body.submissionId).toBe(CIS_HELD.cisDeductions[0].periodData[0].submissionId);
  });

  test("a deletion that fails on the return leaves the months listed and the form as it was", async ({ page }) => {
    await serve(page, ({ method }) => (method === "GET" ? { json: CIS_HELD } : HMRC_FAILED));
    await openPage(page, "cisDeductions");
    await changeHeldMonths(page);
    await page.getByRole("button", { name: "Delete your months" }).click();
    await page.getByRole("button", { name: "Yes, delete" }).click();
    await comeBackFromHmrc(page, "cisDeductions");
    await expect(page.locator("#failureDetail")).toBeVisible();
    await expect(page.locator("#cisContractors")).toContainText("Hartley Groundworks");
    await expect(page.locator("#deduction-1")).toHaveValue("140");
  });

  test("two presses of Back to the year read it once, so a late answer does not clear a change that has begun", async ({ page }) => {
    const sent = await serve(page, ({ method }) => ({ json: method === "GET" ? CIS_HELD : { receiptId: "receipt-1" } }));
    await openPage(page, "cisDeductions");
    await chooseYear(page, "2024-25");
    await page.click("#loadBtn");
    await PAGES.cisDeductions.fill(page);
    await page.click("#saveBtn");
    await expect(page.locator("#cisResults")).toBeVisible();
    sent.length = 0;
    await page.locator("#backToYearBtn").dblclick();
    await expect(page.locator("#cisYear")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(sent).toHaveLength(1);
  });
});

test.describe("reliefs", () => {
  test("a reload after a save that went while the return still read the year does not say that nothing was sent", async ({ page }) => {
    const sent = await serve(page, async ({ method, pathname }) => {
      if (method !== "GET") return { json: { receiptId: "receipt-1" } };
      if (pathname.endsWith("/state-benefits")) await new Promise(() => {});
      return undefined;
    });
    await openPage(page, "reliefs", { permitted: false });
    await chooseYear(page, "2024-25");
    await page.click("#loadBtn");
    await comeBackFromHmrc(page, "reliefs");
    await expect(page.locator("#pensionOutcome")).not.toBeEmpty();
    await page.fill("#pensionRegular", "1200.50");
    await page.click("#savePensionBtn");
    await expect(page.locator("#pensionOutcome")).toContainText("Saved to HMRC.");
    await page.reload({ waitUntil: "load" });
    await expect(page.locator("#nino")).toHaveValue(NINO);
    await expect(page.locator("#statusMessagesContainer")).not.toContainText(NOTHING_SENT);
    expect(writesOf(sent)).toHaveLength(1);
  });

  test("a part that could not be read stays off after a request that fails on the return", async ({ page }) => {
    await serve(page, ({ method, pathname }) => (method === "GET" && !pathname.endsWith("/gift-aid") ? undefined : HMRC_FAILED));
    await openPage(page, "reliefs");
    await chooseYear(page, "2024-25");
    await page.click("#loadBtn");
    await expect(page.locator("#saveGiftAidBtn")).toBeDisabled();
    await expect(page.locator("#loadBtn")).toBeEnabled();
    await page.fill("#pensionRegular", "1200.50");
    await withdrawPermission(page);
    await page.click("#savePensionBtn");
    await comeBackFromHmrc(page, "reliefs");
    await expect(page.locator("#failureDetail")).toBeVisible();
    await expect(page.locator("#pensionRegular")).toHaveValue("1200.50");
    await expect(page.locator("#saveGiftAidBtn")).toBeDisabled();
    await expect(page.locator("#giftAidOutcome")).toContainText("Could not read what HMRC holds");
    await expect(page.locator("#savePensionBtn")).toBeEnabled();
  });

  test("a state benefit that went on the return leaves no dates that would add it again", async ({ page }) => {
    const sent = await serve(page, ({ method }) => (method === "GET" ? undefined : { json: { receiptId: "receipt-1" } }));
    await openPage(page, "reliefs");
    await chooseYear(page, "2024-25");
    await page.click("#loadBtn");
    await expect(page.locator("#loadBtn")).toBeEnabled();
    await page.fill("#benefitStartDate", "2024-05-01");
    await withdrawPermission(page);
    await page.click("#addBenefitBtn");
    await comeBackFromHmrc(page, "reliefs");
    await expect(page.locator("#stateBenefitsOutcome")).toContainText("State benefit added");
    await expect(page.locator("#benefitStartDate")).toHaveValue("");
    expect(writesOf(sent)).toHaveLength(1);
  });
});

test.describe("foreignPropertyDetails", () => {
  test("a property goes to the business whose list is on the page, after two presses of the load button", async ({ page }) => {
    const first = heldBack();
    const sent = await serve(page, async ({ method, businessId }) => {
      if (method !== "GET") return { json: { propertyId: "new" } };
      if (businessId === "XAIS12345678901") await first.released;
      return { json: PROPERTIES };
    });
    await openPage(page, "foreignPropertyDetails");
    await chooseYear(page, "2026-27");
    await page.click("#loadBtn");
    await expect.poll(() => sent.length).toBe(1);
    await page.fill("#businessId", "XAIS99999999999");
    await page.locator("#loadBtn").evaluate((button) => button.click());
    await expect(page.locator("#propertiesPanel")).toBeVisible();
    first.release();
    await page.waitForLoadState("networkidle");
    await PAGES.foreignPropertyDetails.fill(page);
    await page.click("#savePropertyBtn");
    await expect.poll(() => writesOf(sent).length).toBe(1);
    const [property] = writesOf(sent);
    expect(property.businessId).toBe(property.lastRead.businessId);
  });
});

test.describe("taxCalculation", () => {
  async function askWithNoPermission(page) {
    await openPage(page, "taxCalculation", { permitted: false });
    await chooseYear(page, "2023-24");
    await page.selectOption("#calculationType", "in-year");
    await page.click("#triggerBtn");
    await comeBackFromHmrc(page, "taxCalculation");
  }

  test("a calculation is asked for once on the return, and the button is off while it goes", async ({ page }) => {
    const answer = heldBack();
    const sent = await serve(page, async () => {
      await answer.released;
      return { json: CALCULATION };
    });
    await askWithNoPermission(page);
    await expect.poll(() => sent.length).toBe(1);
    expect(await keptRequest(page, "pendingCalculationTriggerRequest")).toBeNull();
    await expect(page.locator("#triggerBtn")).toBeDisabled();
    await page.locator("#triggerBtn").evaluate((button) => button.click());
    answer.release();
    await expect(page.locator("#calculationResults")).toBeVisible();
    await expect(page.locator("#calculationCopy")).toContainText("1,111.11");
    expect(writesOf(sent)).toHaveLength(1);
  });

  test("a calculation that fails on the return leaves the person's choices in the form", async ({ page }) => {
    await serve(page, () => HMRC_FAILED);
    await askWithNoPermission(page);
    await expect(page.locator("#failureDetail")).toBeVisible();
    await expect(page.locator("#triggerForm")).toBeVisible();
    await expect(page.locator("#nino")).toHaveValue(NINO);
    await expect(page.locator("#taxYear")).toHaveValue("2023-24");
    await expect(page.locator("#calculationType")).toHaveValue("in-year");
    await expect(page.locator("#triggerBtn")).toBeEnabled();
  });
});
