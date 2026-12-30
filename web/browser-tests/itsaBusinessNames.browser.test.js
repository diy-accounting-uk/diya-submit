// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaBusinessNames.browser.test.js
// Two or more businesses on the Income Tax dashboard and in the calculation's record, in English and Welsh: the
// name each one has, and figures that can be read on a phone.

import path from "path";
import { test, expect } from "@playwright/test";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const AXE_PATH = path.join(process.cwd(), "node_modules/axe-core/axe.min.js");
const WIDTHS = [1440, 390, 320];

const NAMED = { businessId: "XAIS12345678910", typeOfBusiness: "self-employment", tradingName: "Hargreaves Joinery" };
const BUSINESSES = [
  NAMED,
  { businessId: "XAIS12345678911", typeOfBusiness: "uk-property" },
  { businessId: "XAIS12345678912", typeOfBusiness: "foreign-property" },
  { businessId: "XAIS12345678913", typeOfBusiness: "self-employment" },
];

const CALCULATION = {
  metadata: { calculationId: "041f7e4d-87b9-4d4a-a296-3cfbdf92f7e2", calculationType: "in-year", taxYear: "2025-26" },
  calculation: {
    taxCalculation: { totalIncomeTaxAndNicsDue: 7654.32, incomeTax: {}, nics: {}, totalTaxDeducted: 0 },
    allowancesAndDeductions: {},
    businessProfitAndLoss: [
      {
        incomeSourceId: NAMED.businessId,
        incomeSourceType: NAMED.typeOfBusiness,
        incomeSourceName: NAMED.tradingName,
        taxableProfit: 131200.55,
        totalBroughtForwardIncomeTaxLosses: 1500,
        broughtForwardIncomeTaxLossesUsed: 1500,
        adjustedIncomeTaxLoss: 0,
        taxableProfitAfterIncomeTaxLossesDeduction: 129700.55,
      },
      { incomeSourceId: "XAIS12345678911", incomeSourceType: "uk-property", taxableProfit: 48 },
    ],
  },
  messages: { errors: [], warnings: [], info: [] },
};

const LANGUAGES = [
  {
    language: "en",
    prefix: "",
    choices: [
      "Hargreaves Joinery (Self-employment, XAIS12345678910)",
      "UK property (XAIS12345678911)",
      "Foreign property (XAIS12345678912)",
      "Self-employment (XAIS12345678913)",
    ],
    rows: ["Hargreaves Joinery", "UK property", "Foreign property", "Self-employment"],
    recordNames: ["Hargreaves Joinery", "UK property"],
  },
  {
    language: "cy",
    prefix: "/cy",
    choices: [
      "Hargreaves Joinery (Hunangyflogaeth, XAIS12345678910)",
      "Eiddo yn y DU (XAIS12345678911)",
      "Eiddo tramor (XAIS12345678912)",
      "Hunangyflogaeth (XAIS12345678913)",
    ],
    rows: ["Hargreaves Joinery", "Eiddo yn y DU", "Eiddo tramor", "Hunangyflogaeth"],
    recordNames: ["Hargreaves Joinery", "Eiddo yn y DU"],
  },
];

async function openPage(page, address, language) {
  await page.addInitScript((reader) => localStorage.setItem("siteLanguage", reader), language);
  await serveRealSite(page, { signedIn: true });
  await page.goto(`${SITE_ORIGIN}${address}`, { waitUntil: "load" });
}

async function bestPracticeViolations(page) {
  await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async () =>
    (await window.axe.run(document, { runOnly: { type: "tag", values: ["best-practice"] } })).violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((node) => node.target.join(" ")),
    })),
  );
}

for (const { language, prefix, choices, rows, recordNames } of LANGUAGES) {
  test(`the dashboard names a business with no trading name by its kind in words, ${language}`, async ({ page }) => {
    await openPage(page, `${prefix}/hmrc/itsa/dashboard.html`, language);
    await page.evaluate(async (businesses) => {
      window.itsaAddOns.getItsaIncomeSummary = async () => ({ total: { income: 9600, expenses: 4800 }, profit: { net: 4800 } });
      window.displayBusinessPicker(businesses);
      await window.displayYearToDate(businesses, "QQ123456C", "grant-1");
    }, BUSINESSES);

    await expect(page.locator("#businessPickerList label")).toHaveText(choices);
    await expect(page.locator("#yearToDateRows tr td:first-child")).toHaveText(rows);
    expect(await bestPracticeViolations(page)).toEqual([]);
  });

  test(`each business's figures in the calculation's record are read with no sideways scroll, ${language}`, async ({ page }) => {
    await openPage(page, `${prefix}/hmrc/itsa/taxCalculation.html`, language);
    await page.waitForFunction(() => Boolean(window.displayCalculation));
    await page.evaluate((calculation) => {
      document.getElementById("triggerForm").style.display = "none";
      document.getElementById("calculationResults").style.display = "block";
      window.displayCalculation(calculation, "AB123456C", "2025-26", "in-year");
    }, CALCULATION);

    const sheet = page.locator("section.customer-copy-section").last().locator(".customer-copy-sheet");
    await expect(sheet.locator(".entity")).toHaveText(recordNames);
    await expect(sheet.locator("table")).toHaveCount(recordNames.length);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      expect(await sheet.evaluate((node) => node.scrollWidth - node.clientWidth), `at ${width}px`).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `at ${width}px`).toBe(true);
      const linesOfYear = await sheet.locator("thead tr:first-child th.figure").evaluateAll((headings) =>
        headings.map((heading) => {
          const range = document.createRange();
          range.selectNodeContents(heading);
          return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
        }),
      );
      expect(linesOfYear, `at ${width}px`).toEqual(recordNames.map(() => 1));
    }
  });

  test(`axe's best-practice rules find nothing on the records page, ${language}`, async ({ page }) => {
    await openPage(page, `${prefix}/records.html`, language);
    await expect(page.locator("h1")).toBeVisible();
    expect(await bestPracticeViolations(page)).toEqual([]);
  });
}
