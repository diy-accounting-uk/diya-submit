// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/headingOutline.browser.test.js
// The outline that a screen reader walks: each heading one level under the one that it belongs to, and no two regions of one
// name. axe holds both among its best-practice rules, outside WCAG.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { refillVatFormFromFixtureBook } from "../../behaviour-tests/helpers/vat-fixture-book.js";
import { openForm } from "./companyTaxReturnForm.js";
import { typeLongForm, longSubmission } from "./companyTaxReturnSteps.js";
import { serveRealSite, SITE_ORIGIN, declineConsent } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const PERIOD = { periodStart: "2026-07-01", periodEnd: "2026-09-30" };
const LISTED = { periodKey: "26C3", start: PERIOD.periodStart, end: PERIOD.periodEnd, due: "2026-11-07", status: "O" };
const BOXES = { vatDueSales: 2304.4, vatReclaimedCurrPeriod: 483.4, totalValueSalesExVAT: 11522, totalValuePurchasesExVAT: 2417 };
const RECEIPT = { formBundleNumber: "845236917204", processingDate: "2026-10-14T10:00:01.000Z", paymentIndicator: "BANK" };

async function bestPracticeFaults(page) {
  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
  return page.evaluate(async () => {
    const { violations } = await window.axe.run(document, { runOnly: ["best-practice"] });
    return violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(" ")).join(", ")}`);
  });
}

// Each Income Tax page that draws the filing result, with the container it draws it in.
const INCOME_TAX_RESULTS = {
  adjustments: "adjustmentResults",
  annualSubmission: "annualSubmissionResults",
  cisDeductions: "cisResults",
  finalDeclaration: "finalDeclarationResults",
  foreignPropertyAdjustments: "adjustmentResults",
  foreignPropertyAnnualSubmission: "annualSubmissionResults",
  foreignPropertyPeriod: "foreignPropertyPeriodResults",
  foreignPropertyPeriodAmend: "periodAmendResults",
  lossesAndClaims: "lossesResults",
  selfEmploymentPeriod: "selfEmploymentPeriodResults",
  selfEmploymentPeriodAmend: "periodAmendResults",
  taxLiabilityAdjustments: "adjustmentsResults",
  ukPropertyAdjustments: "adjustmentResults",
  ukPropertyAnnualSubmission: "annualSubmissionResults",
  ukPropertyPeriod: "ukPropertyPeriodResults",
  ukPropertyPeriodAmend: "periodAmendResults",
};

// Draws a filed result with its copy, by the shared scripts, in a page's own container.
function drawResultWithCopy(page, containerId) {
  return page.evaluate(async (id) => {
    const { renderFilingResult } = await import("/lib/filing-result-panel.js");
    const { customerCopyHtml } = await import("/lib/submission-record.js");
    const container = document.getElementById(id);
    for (const view of container.parentElement.children)
      if (view.matches("div")) view.style.display = view === container ? "block" : "none";
    const copy = document.createElement("div");
    copy.innerHTML = customerCopyHtml({
      title: "Your copy of the annual submission for 2025-26",
      status: { kind: "accepted", text: "Accepted by HMRC" },
      date: "14 December 2026",
      sections: [{ heading: "What you sent", recordHtml: "<h2>Annual submission</h2>" }],
      links: [{ href: "dashboard.html", text: "Back to Income Tax" }],
    });
    container.append(copy);
    renderFilingResult(container, { heading: "Annual submission saved", receiptHref: "../receipt/receipts.html" });
  }, containerId);
}

const outline = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("main :is(h2, h3, h4, h5)")]
      .filter((heading) => heading.checkVisibility())
      .map((heading) => Number(heading.getAttribute("aria-level") ?? heading.tagName[1])),
  );

for (const language of ["en", "cy"]) {
  const prefix = language === "cy" ? "/cy" : "";

  test(`the VAT form has one outline from the empty form to the receipt (${language})`, async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-10-14T10:00:00Z"));
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) => {
        if (url.pathname === "/api/v1/bundle") return { bundles: [{ bundleId: "resident-pro", allocated: true, tokensRemaining: 97 }] };
        if (url.pathname === "/api/v1/hmrc/vat/obligation") return { obligations: [LISTED] };
        return url.pathname === "/api/v1/hmrc/vat/return" ? { receipt: RECEIPT } : {};
      },
    });
    await page.addInitScript((siteLanguage) => {
      localStorage.setItem("siteLanguage", siteLanguage);
      sessionStorage.setItem("hmrcGrantId", "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f");
      sessionStorage.setItem("hmrcTokenScope", "write:vat read:vat");
    }, language);
    await page.goto(`${SITE_ORIGIN}${prefix}/hmrc/vat/submitVat.html`, { waitUntil: "load" });
    await declineConsent(page);
    await expect(page.locator("#booksImportHeading")).toBeVisible();
    expect(await bestPracticeFaults(page)).toEqual([]);
    expect((await outline(page)).slice(0, 4)).toEqual([2, 3, 3, 2]);

    await refillVatFormFromFixtureBook(page, { ...PERIOD, boxes: BOXES });
    await page.fill("#vatNumber", "376543219");
    await page.locator("#vatNumber").blur();
    await expect(page.locator("#obligationChoiceGroup")).toBeVisible();
    expect(await bestPracticeFaults(page)).toEqual([]);

    await page.check("#declaration");
    await page.locator("#submitBtn").click();
    await expect(page.locator("#receiptDisplay")).toBeVisible();
    expect(await bestPracticeFaults(page)).toEqual([]);
  });

  test(`the review of a long period heads each return's boxes and computations alike (${language})`, async ({ page }) => {
    await page.addInitScript((siteLanguage) => localStorage.setItem("siteLanguage", siteLanguage), language);
    await openForm(page, [], longSubmission(), { pageUrl: `${SITE_ORIGIN}${prefix}/companies-house/fileCompanyTaxReturn.html` });
    await typeLongForm(page);
    await page.locator("#previewBtn").click();
    await expect(page.locator("#review-return-2")).toBeVisible();
    await declineConsent(page);
    expect(await bestPracticeFaults(page)).toEqual([]);
  });

  for (const [name, containerId] of Object.entries(INCOME_TAX_RESULTS)) {
    test(`the result of ${name} stands straight under the page's heading, apart from its copy (${language})`, async ({ page }) => {
      await serveRealSite(page, { signedIn: true });
      await page.addInitScript((siteLanguage) => localStorage.setItem("siteLanguage", siteLanguage), language);
      await page.goto(`${SITE_ORIGIN}${prefix}/hmrc/itsa/${name}.html`, { waitUntil: "load" });
      await declineConsent(page);
      await drawResultWithCopy(page, containerId);
      expect((await outline(page)).slice(0, 3)).toEqual([2, 2, 3]);
      expect(await bestPracticeFaults(page)).toEqual([]);
    });
  }

  test(`a company filing's result stands under the heading of its view (${language})`, async ({ page }) => {
    await serveRealSite(page, { signedIn: true });
    await page.addInitScript((siteLanguage) => localStorage.setItem("siteLanguage", siteLanguage), language);
    await page.goto(`${SITE_ORIGIN}${prefix}/companies-house/allotShares.html`, { waitUntil: "load" });
    await declineConsent(page);
    await page.evaluate(() => showView("resultView"));
    await drawResultWithCopy(page, "filingResult");
    expect((await outline(page)).slice(0, 3)).toEqual([2, 3, 2]);
    expect(await bestPracticeFaults(page)).toEqual([]);
  });

  test(`Choose a bundle has the space that the next heading has (${language})`, async ({ page }) => {
    await serveRealSite(page, { signedIn: true, apiHandler: () => ({ bundles: [] }) });
    await page.addInitScript((siteLanguage) => localStorage.setItem("siteLanguage", siteLanguage), language);
    await page.goto(`${SITE_ORIGIN}${prefix}/bundles.html`, { waitUntil: "load" });
    const spaceOver = (heading, before) =>
      page.evaluate(
        ([one, other]) =>
          document.querySelector(one).getBoundingClientRect().top - document.querySelector(other).getBoundingClientRect().bottom,
        [heading, before],
      );
    const next = await spaceOver(".bundles-section:has(#passEntryForm) > h2", ".bundles-block");
    expect(next).toBeGreaterThan(40);
    expect(await spaceOver(".bundles-block > .bundles-section > h2", ".bundles-block > [data-requires-sign-in]")).toBeCloseTo(next, 0);
  });
}
