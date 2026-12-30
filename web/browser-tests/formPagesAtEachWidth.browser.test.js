// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/formPagesAtEachWidth.browser.test.js
// Seven pages as a reader meets them, in English and Welsh, from a wide screen to a narrow phone: a check box beside
// its words, a refusal in words, the whole name of a filing, one style for a copy's side headings, and no label alone.

import { test, expect } from "@playwright/test";
import path from "path";
import { registerCompany, TEST_EMAIL_DOMAIN } from "@app/http-simulator/fixtures/register.js";
import { HMRC_SCOPE } from "./itsaSentRequests.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";
import { recordScreenshotPath, pageScrollsSideways } from "./submissionRecordAssets.js";

const AXE_PATH = path.join(process.cwd(), "node_modules/axe-core/axe.min.js");
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const WIDTHS = [1440, 1280, 390, 320];
const COMPANY = registerCompany("00000001");
const LONG_EMAIL = `company.secretary.and.accounts@${TEST_EMAIL_DOMAIN}`;
const GRANT_ID = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f";
const CALCULATION_ID = "4557ecb5-fd32-48cc-81f5-e6acd1099f3c";
const PASS = { bundleId: "resident-pro", allocated: true, tokensGranted: 100, tokensRemaining: 100 };

const filing = (name, kind, periodStart, periodEnd) => ({
  name,
  kind,
  companyNumber: COMPANY.number,
  periodStart,
  periodEnd,
  timestamp: name.slice(0, 24),
});
const FILINGS = [
  filing("2026-12-26T10:15:00.000Z-00001A.json", "companies-house-accounts", "2025-04-01", "2026-03-31"),
  filing("2025-11-30T10:15:00.000Z-00001B.json", "company-tax-return", "2024-04-01", "2025-03-31"),
];
const PERIOD_OF_ACCOUNTS = { periodStart: FILINGS[0].periodStart, periodEnd: FILINGS[0].periodEnd };
const ADDRESS = {
  etag: "etag-1",
  premises: "3",
  addressLine1: "Church Street",
  locality: "Whitby",
  postalCode: "YO22 4DE",
  country: "England",
};
const CALCULATION = {
  metadata: { calculationId: CALCULATION_ID, calculationType: "intent-to-finalise", calculationTimestamp: "2026-10-24T13:03:44.000Z" },
  inputs: { incomeSources: { businessIncomeSources: [{ incomeSourceId: "XAIS12345678901", incomeSourceType: "self-employment" }] } },
  calculation: {
    taxCalculation: {
      totalIncomeTaxAndNicsDue: 1900,
      incomeTax: { totalIncomeTaxDue: 1400 },
      nics: { totalNic: 500 },
      totalTaxDeducted: 0,
    },
  },
};

const ANSWERS = {
  "/api/v1/bundle": { bundles: [PASS], tokensRemaining: 100 },
  "/api/v1/hmrc/receipt": { receipts: FILINGS, filingsInProgress: [], companyTaxReturnsInProgress: [] },
  [`/api/v1/companies-house/company/${COMPANY.number}`]: {
    companyNumber: COMPANY.number,
    companyName: COMPANY.name,
    jurisdiction: "england-wales",
  },
  [`/api/v1/companies-house/company/${COMPANY.number}/registered-office-address`]: ADDRESS,
  [`/api/v1/companies-house/company/${COMPANY.number}/registered-email-address/eligibility`]: {
    eligibilityStatusCode: "COMPANY_VALID_FOR_SERVICE",
  },
  "/api/v1/companies-house/transaction": { transactionId: "transaction-1", status: "open" },
  "/api/v1/hmrc/itsa/calculation": CALCULATION,
  "/api/v1/hmrc/itsa/final-declaration": { receiptId: "2026-10-24T13:20:05.123Z-receipt", correlationId: "corr-1" },
};

async function openPage(page, address, language, answers = {}) {
  await serveRealSite(page, { signedIn: true, apiHandler: (url) => ({ ...ANSWERS, ...answers })[url.pathname] });
  await page.addInitScript(
    ([choice, grantId, scope]) => {
      window.RTCPeerConnection = undefined;
      localStorage.setItem("siteLanguage", choice);
      localStorage.setItem("consent.analytics", "declined");
      localStorage.setItem("consent.rum", "declined");
      sessionStorage.setItem("hmrcGrantId", grantId);
      sessionStorage.setItem("hmrcTokenScope", scope);
    },
    [language, GRANT_ID, HMRC_SCOPE],
  );
  await page.route("https://api.ipify.org/**", (route) => route.fulfill({ json: { ip: "203.0.113.7" } }));
  await page.goto(`${SITE_ORIGIN}/${language === "cy" ? "cy/" : ""}${address}`, { waitUntil: "load" });
}

// The empty space from the foot of one part to the head of the next, in pixels. One read gives both places, because the
// page can scroll between two.
async function spaceBetween(above, below) {
  return above.evaluate(
    (upper, lower) => lower.getBoundingClientRect().top - upper.getBoundingClientRect().bottom,
    await below.elementHandle(),
  );
}

async function axeViolations(page) {
  await page.addScriptTag({ path: AXE_PATH });
  return page.evaluate(async (tags) => {
    const { violations } = await window.axe.run(document, { runOnly: { type: "tag", values: tags } });
    return violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`);
  }, WCAG_TAGS);
}

// Runs the check at each width, with a picture of the part in light and dark, then axe over the page.
async function atEachWidth(page, name, part, check) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await check(width);
    expect(await pageScrollsSideways(page), `at ${width}`).toBe(false);
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await part.screenshot({ path: recordScreenshotPath(`${name}-${colorScheme}`, width) });
    }
  }
  expect(await axeViolations(page)).toEqual([]);
}

const WORDS = {
  en: {
    postcode: "Postcode: Companies House does not take LS12 3A as a postcode. Check it, then start a new filing.",
    changed: "The current address you looked up: the address on the register changed after you looked it up. Start a new filing to see it.",
    unknown: "Premises: premises-not-served",
    email: `New registered email address: Companies House does not take ${LONG_EMAIL} as the registered email address. Check it, then start a new filing.`,
    statement:
      "The appropriate email address statement: Companies House does not take the statement. Start a new filing and confirm it again.",
    refused: "Companies House refused an answer. The result below names it.",
    filings: [
      "Accounts filed at Companies House, 1 April 2025 to 31 March 2026, filed 26 December 2026",
      "Company Tax Return, 1 April 2024 to 31 March 2025, filed 30 November 2025",
    ],
    declared: "What you declared",
  },
  cy: {
    postcode: "Cod post: nid yw Tŷ’r Cwmnïau yn derbyn LS12 3A fel cod post. Gwiriwch ef, yna dechreuwch ffeilio newydd.",
    changed: /newidiodd y cyfeiriad ar y gofrestr ar ôl i chi chwilio amdano\. Dechreuwch ffeilio newydd i’w weld\.$/,
    unknown: /: premises-not-served$/,
    email: `Cyfeiriad e-bost cofrestredig newydd: nid yw Tŷ’r Cwmnïau yn derbyn ${LONG_EMAIL} fel y cyfeiriad e-bost cofrestredig. Gwiriwch ef, yna dechreuwch ffeilio newydd.`,
    statement:
      "Y datganiad cyfeiriad e-bost priodol: nid yw Tŷ’r Cwmnïau yn derbyn y datganiad. Dechreuwch ffeilio newydd a’i gadarnhau eto.",
    refused: "Gwrthododd Tŷ’r Cwmnïau un o’ch atebion. Mae’r canlyniad isod yn ei enwi.",
    filings: [/1 Ebrill 2025.*31 Mawrth 2026.*26 Rhagfyr 2026/, /1 Ebrill 2024.*31 Mawrth 2025.*30 Tachwedd 2025/],
    declared: null,
  },
};

for (const language of ["en", "cy"]) {
  const words = WORDS[language];

  test(`the box of a pension from a former employer stands beside its words, ${language}`, async ({ page }) => {
    await openPage(page, "hmrc/itsa/income.html", language);
    await page.locator("#nino").fill("QQ123456C");
    await page.locator("#taxYear").selectOption({ index: 1 });
    await page.locator("#loadBtn").click();
    const box = page.locator("#occupationalPension");
    await expect(box).toBeVisible({ timeout: 20_000 });
    await atEachWidth(page, `income-pension-${language}`, page.locator("section", { has: box }), async (width) => {
      const { gap, drop } = await box.evaluate((node) => {
        const [boxAt, labelAt] = [node, node.labels[0]].map((part) => part.getBoundingClientRect());
        return { gap: labelAt.left - boxAt.right, drop: Math.abs(labelAt.top - boxAt.top) };
      });
      expect(gap, `at ${width}`).toBeGreaterThan(0);
      expect(drop, `at ${width}`).toBeLessThan(8);
      const heading = page.locator("#pensionsHeading");
      expect(await spaceBetween(page.locator("#employmentsSection .button-group").last(), heading), `at ${width}`).toBeGreaterThan(15);
    });
  });

  test(`each filing of a joint row stands beside the row's label, ${language}`, async ({ page }) => {
    const jointFilingId = "0b8f6f0e-6d3e-4a39-9a55-2f1f4c6d8a10";
    const receipts = [FILINGS[0], { ...FILINGS[1], ...PERIOD_OF_ACCOUNTS }].map((receipt) => ({ ...receipt, jointFilingId }));
    await openPage(page, "hmrc/receipt/receipts.html", language, { "/api/v1/hmrc/receipt": { receipts } });
    const entries = page.locator("#receiptsTable .receipt-entry");
    await expect(entries).toHaveCount(2);
    await atEachWidth(page, `joint-row-${language}`, page.locator("#receiptsTable"), async (width) => {
      const [first, second] = await entries.evaluateAll((parts) => parts.map((part) => part.getBoundingClientRect().left));
      expect(second, `at ${width}`).toBe(first);
    });
  });

  test(`a refused registered office says why in words, and a code with no words shows as it came, ${language}`, async ({ page }) => {
    await openPage(page, "companies-house/changeRegisteredOffice.html", language);
    await page.route("**/api/v1/companies-house/transaction/transaction-1", (route) =>
      route.fulfill({
        status: 422,
        json: {
          isValid: false,
          errors: [
            { type: "ch:validation", error: "postal-code-invalid", location: "$.postal_code" },
            { type: "ch:service", error: "etag-mismatch", location: "$.reference_etag" },
            { type: "ch:validation", error: "premises-not-served", location: "$.premises" },
          ],
        },
      }),
    );
    await page.evaluate(
      ([number, grantId]) => {
        sessionStorage.setItem("companiesHouseGrantId", grantId);
        sessionStorage.setItem("companiesHouseTokenExpiresAt", String(Date.now() + 3_600_000));
        sessionStorage.setItem("companiesHouseTokenScope", window.companiesHouseScope(number, "registered-office-address"));
      },
      [COMPANY.number, GRANT_ID],
    );
    await page.locator("#companyNumber").fill(COMPANY.number);
    await page.locator("#companyLookupBtn").click();
    for (const [id, value] of Object.entries({ premises: "13", addressLine1: "Bedford Road", locality: "Leeds", postalCode: "LS12 3A" })) {
      await page.locator(`#${id}`).fill(value);
    }
    await page.locator("#country").selectOption("England");
    await page.locator("#acceptOfficeStatement").check();
    await page.locator("#continueBtn").click();
    await page.locator("#submitFilingBtn").click();
    const reasons = page.locator("#validationErrors p");
    await expect(reasons).toHaveText([words.postcode, words.changed, words.unknown]);
    await expect(page.locator("#failureDetail")).toContainText(words.refused);
    await atEachWidth(page, `office-refused-${language}`, page.locator("#resultView"), async () => {
      await expect(page.locator("#validationErrors")).toBeInViewport();
    });
  });

  test(`a refused registered email address says why in words, ${language}`, async ({ page }) => {
    await openPage(page, "companies-house/changeRegisteredEmail.html", language);
    await page.route("**/api/v1/companies-house/transaction/transaction-1", (route) =>
      route.fulfill({
        status: 422,
        json: {
          isValid: false,
          errors: [
            { type: "ch:validation", error: "a-code-of-companies-house", location: "$.registered_email_address" },
            { type: "ch:validation", error: "another_code", location: "$.accept_appropriate_email_address_statement" },
            { type: "ch:service", error: "a-code-about-no-field" },
          ],
        },
      }),
    );
    await page.evaluate(
      ([number, grantId]) => {
        sessionStorage.setItem("companiesHouseGrantId", grantId);
        sessionStorage.setItem("companiesHouseTokenExpiresAt", String(Date.now() + 3_600_000));
        sessionStorage.setItem("companiesHouseTokenScope", window.companiesHouseScope(number, "registered-email-address"));
      },
      [COMPANY.number, GRANT_ID],
    );
    await page.locator("#companyNumber").fill(COMPANY.number);
    await page.locator("#companyLookupBtn").click();
    await page.locator("#registeredEmailAddress").fill(LONG_EMAIL);
    await page.locator("#acceptEmailStatement").check();
    await page.locator("#continueBtn").click();
    await page.locator("#submitFilingBtn").click();
    await expect(page.locator("#validationErrors p")).toHaveText([words.email, words.statement, "a-code-about-no-field"]);
    await expect(page.locator("#failureDetail")).toContainText(words.refused);
    await atEachWidth(page, `email-refused-${language}`, page.locator("#resultView"), async (width) => {
      const reasons = page.locator("#validationErrors");
      await expect(reasons).toBeInViewport();
      expect(await reasons.evaluate((node) => node.scrollWidth - node.clientWidth), `the reasons fit at ${width}`).toBe(0);
    });
  });

  test(`each filing that can fill the accounts shows its whole name, ${language}`, async ({ page }) => {
    await openPage(page, "companies-house/fileMicroEntityAccounts.html", language);
    await page.locator("#companyNumber").fill(COMPANY.number);
    await page.locator("#companyLookupBtn").click();
    const filings = page.locator("#filedReceipts");
    await expect(filings).toBeVisible({ timeout: 20_000 });
    await expect(filings.locator("label")).toHaveText(words.filings);
    await expect(filings.locator("input").first()).toBeChecked();
    await atEachWidth(page, `filings-to-fill-${language}`, filings, async (width) => {
      const cut = await filings
        .locator("label")
        .evaluateAll((labels) => labels.filter((label) => label.scrollWidth > label.clientWidth).map((label) => label.textContent));
      expect(cut, `at ${width}`).toEqual([]);
      expect(await spaceBetween(page.locator("#booksImportDrop"), filings), `at ${width}`).toBeGreaterThan(8);
    });
  });

  test(`the side headings of a filed declaration look alike, and the result's own heading stands out, ${language}`, async ({ page }) => {
    await openPage(page, "hmrc/itsa/finalDeclaration.html", language);
    await page.locator("#nino").fill("QQ123456C");
    await page.locator("#taxYear").selectOption("2024-25");
    await page.locator("#calculationId").fill(CALCULATION_ID);
    await page.locator("#retrieveBtn").click();
    await page.locator("#declarationTick").check({ timeout: 20_000 });
    const lookOf = (heading) =>
      heading.evaluate((node) => {
        const { color, fontSize } = getComputedStyle(node);
        return { color, fontSize };
      });
    const beforeFiling = await lookOf(page.locator(".customer-copy-section-heading").first());
    await page.locator("#submitDeclarationBtn").click();
    const results = page.locator("#finalDeclarationResults");
    const declared = results.locator(".customer-copy-section-heading").first();
    await expect(declared).toBeVisible({ timeout: 20_000 });
    if (words.declared) await expect(declared).toHaveText(words.declared);
    expect(await lookOf(declared)).toEqual(beforeFiling);
    expect((await lookOf(results.locator(".filing-result > h3"))).color).not.toBe(beforeFiling.color);
    const record = results.locator(".submission-record").first();
    await atEachWidth(page, `declared-${language}`, results, async (width) => {
      const paddings = await record
        .locator(".entity, .reference, h2, .subtitle")
        .evaluateAll((lines) => lines.map((line) => Number.parseFloat(getComputedStyle(line).paddingLeft)));
      expect(Math.min(...paddings), `at ${width}`).toBeGreaterThan(8);
    });
  });
}

test("a physical pass that is made shows no label of the choice that made it", async ({ page }) => {
  await openPage(page, "passes/generate-physical.html?code=clear-tacky-staff-pulse", "en");
  await expect(page.locator("#passResult")).toBeVisible();
  await expect(page.locator("#generatedPassCode")).toHaveText("clear-tacky-staff-pulse");
  const noLabel = async () => {
    await expect(page.locator("#productTypeGroup")).toBeHidden();
    await expect(page.getByText("Product type")).toBeHidden();
  };
  await atEachWidth(page, "physical-pass", page.locator("main"), noLabel);
});
