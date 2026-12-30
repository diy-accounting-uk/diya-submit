// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/recordTableHeaders.browser.test.js
// The page's copy of each kind of record that has a statement table, by axe's best-practice rules, in English and Welsh.

import path from "path";
import { test, expect } from "@playwright/test";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const AXE_PATH = path.join(process.cwd(), "node_modules/axe-core/axe.min.js");
const YEAR = { nino: "QQ123456C", taxYear: "2025-26" };
const BUSINESS = { ...YEAR, kind: "self-employment", businessId: "XAIS12345678910" };
const SAVED = { savedAt: "2026-10-24T13:03:44.000Z", correlationId: "a7c9f2d0" };
const CALCULATION = {
  metadata: { calculationId: "041f7e4d-87b9-4d4a-a296-3cfbdf92f7e2" },
  calculation: {
    taxCalculation: { totalIncomeTaxAndNicsDue: 7654.32 },
    businessProfitAndLoss: [{ incomeSourceId: BUSINESS.businessId, incomeSourceName: "Hargreaves Joinery", taxableProfit: 31200 }],
  },
};
const FIGURE_ROWS = [{ field: "totalNic", label: "National Insurance", value: 1454.2, kind: "money" }];

// Each record by the module and the function that write it.
const RECORDS = [
  {
    record: "Company Tax Return",
    module: "filing-result-record.js",
    write: "ctResultCopyHtml",
    filed: {
      company: { companyName: "Hargreaves Joinery Ltd", companyNumber: "00000001" },
      utr: "8596148860",
      boxes: { 30: "2025-04-01", 35: "2026-03-31", 145: 42000, 440: 7980, 525: 7980 },
      computation: [{ label: "Profit for the period", value: 42000 }],
      losses: [],
      outcome: { correlationId: "CORR0001", receiptId: "receipt-1" },
      dateText: "24 October 2026",
    },
  },
  {
    record: "annual submission",
    module: "itsa-submission-record.js",
    write: "annualCopyHtml",
    filed: {
      ...BUSINESS,
      ...SAVED,
      sent: { adjustments: { includedNonTaxableProfits: 200 }, allowances: { annualInvestmentAllowance: 900 } },
    },
  },
  {
    record: "quarterly update",
    module: "itsa-submission-record.js",
    write: "periodCopyHtml",
    filed: {
      ...BUSINESS,
      period: {
        periodDates: { periodStartDate: "2025-04-06", periodEndDate: "2025-07-05" },
        periodIncome: { turnover: 12000 },
        periodExpenses: { costOfGoods: 4000 },
      },
    },
  },
  {
    record: "losses and claims",
    module: "itsa-submission-record.js",
    write: "lossesCopyHtml",
    filed: { ...BUSINESS, ...SAVED, sent: { losses: { broughtForwardLosses: 1500 } } },
  },
  {
    record: "tax liability adjustments",
    module: "itsa-submission-record.js",
    write: "adjustmentsCopyHtml",
    filed: { ...YEAR, ...SAVED, carryBackLossesDecrease: { incomeTax: 600 } },
  },
  {
    record: "calculation",
    module: "itsa-calculation-record.js",
    write: "calculationCopyHtml",
    filed: { ...YEAR, calculation: CALCULATION, breakdownRows: FIGURE_ROWS, allowanceRows: FIGURE_ROWS },
  },
  {
    record: "final declaration",
    module: "itsa-calculation-record.js",
    write: "declarationCopyHtml",
    filed: { ...YEAR, calculation: CALCULATION, breakdownRows: FIGURE_ROWS },
  },
];

const VAT_RETURN = {
  vatDueSales: 1234.56,
  vatDueAcquisitions: 0,
  totalVatDue: 1234.56,
  vatReclaimedCurrPeriod: 234.5,
  netVatDue: 1000.06,
  totalValueSalesExVAT: 6173,
  totalValuePurchasesExVAT: 1172,
  totalValueGoodsSuppliedExVAT: 0,
  totalAcquisitionsExVAT: 0,
};

async function openPage(page, language) {
  await page.addInitScript((reader) => localStorage.setItem("siteLanguage", reader), language);
  await serveRealSite(page, { signedIn: true });
  await page.goto(`${SITE_ORIGIN}${language === "cy" ? "/cy" : ""}/hmrc/itsa/taxCalculation.html`, { waitUntil: "load" });
  await page.evaluate(() => {
    const copy = document.createElement("div");
    copy.id = "copy";
    document.querySelector("main").append(copy);
  });
}

async function expectNoEmptyHeader(page) {
  expect(await page.locator("#copy table.statement thead").count()).toBeGreaterThan(0);
  await page.addScriptTag({ path: AXE_PATH });
  const violations = await page.evaluate(async () =>
    (await window.axe.run("#copy", { runOnly: { type: "tag", values: ["best-practice"] } })).violations.map(({ id, nodes }) => ({
      id,
      targets: nodes.map((node) => node.target.join(" ")),
    })),
  );
  expect(violations).toEqual([]);
}

for (const language of ["en", "cy"]) {
  for (const { record, module, write, filed } of RECORDS) {
    test(`the copy of the ${record} has no empty table header, ${language}`, async ({ page }) => {
      await openPage(page, language);
      await page.evaluate(
        async ([file, name, input]) => {
          const [writers, { mountCopy }] = await Promise.all([import(`/lib/${file}`), import("/lib/itsa-calculation-record.js")]);
          mountCopy(document.getElementById("copy"), writers[name](input));
        },
        [module, write, filed],
      );
      await expectNoEmptyHeader(page);
    });
  }

  test(`the copy of the VAT return has no empty table header, ${language}`, async ({ page }) => {
    await openPage(page, language);
    await page.evaluate(async (data) => {
      const [{ customerCopyHtml }, { vatReturnRecordSections }, { mountCopy }] = await Promise.all([
        import("/lib/submission-record.js"),
        import("/lib/vat-return-record.js"),
        import("/lib/itsa-calculation-record.js"),
      ]);
      const { moneyHtml, turnoverHtml } = vatReturnRecordSections({
        data,
        vatNumber: "123456789",
        periodHtml: "1 July 2026 to 30 September 2026",
        declarationHtml: "",
      });
      const copy = customerCopyHtml({
        title: "VAT",
        status: { kind: "held", text: "HMRC" },
        date: "24 October 2026",
        sections: [
          { heading: "1 - 5", recordHtml: moneyHtml },
          { heading: "6 - 9", recordHtml: turnoverHtml },
        ],
      });
      mountCopy(document.getElementById("copy"), copy);
    }, VAT_RETURN);
    await expectNoEmptyHeader(page);
  });
}
