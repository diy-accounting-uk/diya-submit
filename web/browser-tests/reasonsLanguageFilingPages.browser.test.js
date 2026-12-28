// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/reasonsLanguageFilingPages.browser.test.js
// On the pages that file, a reason in the words of Companies House or HMRC is marked as English, and Submit's own
// sentences are not, in English and in Welsh.

import { test, expect } from "@playwright/test";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";
import { PAGE_URL, openForm, dropBook, completeTheAnswersTheBookLeaves } from "./companyTaxReturnForm.js";
import { longSubmission, sendBoth, typeLongForm } from "./companyTaxReturnSteps.js";

const REASON = { rejectCode: "9001", description: "The company number does not match the company name." };
const REASON_TEXT = `${REASON.rejectCode}: ${REASON.description}`;
const NOT_RECEIVED = { rejectCode: "NOT-RECEIVED", description: "Companies House did not receive this filing." };

const WORDS = {
  en: { site: "", error: "Error", ownSentence: "Companies House did not receive this filing. Nothing was filed. File it again." },
  cy: { site: "cy/", error: "Gwall", ownSentence: "Ni chafodd Tŷ’r Cwmnïau y ffeilio hwn. Ni ffeiliwyd dim. Ffeiliwch ef eto." },
};

async function expectNoViolations(page, selector) {
  await expect(page.locator(selector)).toBeVisible();
  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
  const violations = await page.evaluate(async (part) => {
    const results = await window.axe.run(document.querySelector(part), {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
    });
    return results.violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(" ")).join(", ")}`);
  }, selector);
  expect(violations).toEqual([]);
}

// The first line is Companies House's reason, and the second is our own sentence.
async function expectReasonThenOwnSentence(lines, ownSentence) {
  await expect(lines).toHaveText([REASON_TEXT, ownSentence]);
  await expect(lines.nth(0)).toHaveAttribute("lang", "en");
  await expect(lines.nth(1)).not.toHaveAttribute("lang", /.*/);
}

for (const language of ["en", "cy"]) {
  const words = WORDS[language];

  const openPage = async (page, pagePath) => {
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) => (url.pathname === "/api/v1/bundle" ? { bundles: [{ bundleId: "resident-ltd", allocated: true }] } : undefined),
    });
    await page.addInitScript((choice) => {
      localStorage.setItem("siteLanguage", choice);
      localStorage.setItem("consent.rum", "declined");
      localStorage.setItem("consent.analytics", "declined");
    }, language);
    await page.goto(`${SITE_ORIGIN}/${words.site}${pagePath}`, { waitUntil: "load" });
  };

  for (const pageName of ["fileMicroEntityAccounts", "fileSmallCompanyAccounts", "fileConfirmationStatement"])
    test(`${pageName} marks the reason of Companies House as English, ${language}`, async ({ page }) => {
      await openPage(page, `companies-house/${pageName}.html`);
      await page.evaluate(
        (rejections) => {
          window.renderRejections(rejections);
          for (let part = document.getElementById("rejections"); part; part = part.parentElement)
            if (getComputedStyle(part).display === "none") part.style.display = "block";
        },
        [REASON, NOT_RECEIVED],
      );
      await expectReasonThenOwnSentence(page.locator("#rejections p"), words.ownSentence);
      await expectNoViolations(page, "#rejections");
    });

  test(`a rejected PSC statement marks the reason of Companies House as English, ${language}`, async ({ page }) => {
    await openPage(page, "companies-house/fileConfirmationStatement.html");
    await page.evaluate(
      (rejections) => {
        const statement = document.createElement("div");
        const result = document.createElement("div");
        result.id = "pscResult";
        window.pscSubmitButtonOf = () => document.createElement("button");
        statement.append(result);
        document.querySelector("main").append(statement);
        window.showPscOutcome(result, {}, { submissionNumber: "00001A", statusCode: "REJECT", rejections });
      },
      [REASON, NOT_RECEIVED],
    );
    await expect(page.locator("#pscResult p").first()).not.toHaveAttribute("lang", /.*/);
    await expectReasonThenOwnSentence(page.locator("#pscResult p:not(:first-child)"), words.ownSentence);
    await expectNoViolations(page, "#pscResult");
  });

  test(`a company form marks the reasons of an earlier filing and of its own as English, ${language}`, async ({ page }) => {
    await openPage(page, "companies-house/ceasePsc.html");
    await page.evaluate(
      ({ reason, ownReason }) => {
        const refusal = { status: 409, body: { code: "COMPANIES_HOUSE_FILING_IN_PROGRESS", submissionNumber: "00001A", message: "Held" } };
        let isHeld = true;
        window.submitCompaniesHouseForm = async () => {
          if (!isHeld) return { submissionNumber: "00001B", pollInterval: 1 };
          isHeld = false;
          throw Object.assign(new Error("Held"), refusal);
        };
        window.pollCompaniesHouseForm = async (kind, submissionNumber) => ({
          submissionNumber,
          statusCode: "REJECT",
          rejections: submissionNumber === "00001A" ? [reason] : [reason, ownReason],
        });
        const result = document.createElement("div");
        result.id = "formResult";
        document.querySelector("main").append(result);
        window.companiesHouseFormPage.fileAndShowOutcome({
          kind: "psc-cessation",
          form: {},
          result,
          filed: { company: { companyNumber: "00000001", companyName: "HELD LTD" }, filed: "Notice" },
        });
      },
      { reason: REASON, ownReason: NOT_RECEIVED },
    );
    await expect(page.locator("#formResult p[lang]")).toHaveText([REASON_TEXT]);
    await expect(page.locator('#formResult p[lang="en"]')).toHaveCount(1);
    await expectNoViolations(page, "#formResult");

    await page.locator("#refileBtn").click();
    await expect(page.locator("#formResult")).toContainText(words.ownSentence, { timeout: 15_000 });
    await expect(page.locator("#formResult p[lang]")).toHaveText([REASON_TEXT]);
    await expectNoViolations(page, "#formResult");
  });

  test(`the errors of a failed filing are marked as English, and a sentence of Submit's is not, ${language}`, async ({ page }) => {
    await openPage(page, "companies-house/fileMicroEntityAccounts.html");
    await page.addScriptTag({ url: "/lib/itsa-add-on-rejections.js" });
    const show = (error, service) =>
      page.evaluate(
        async ({ fields, message, service }) => {
          const { classifyFilingFailure, showFailureDetail } = await import("/lib/filing-failure.js");
          const failure = classifyFilingFailure(Object.assign(new Error(message), fields), { service });
          showFailureDetail(document, { sent: "Sent", answers: "Answers", failure });
        },
        { ...error, service },
      );
    const errors = page.locator("#failureDetail [data-part=errors] li");

    const own = await page.evaluate(() => window.itsaAddOnRejections.sentenceFor("RULE_START_DATE_AFTER_TAX_YEAR_END"));
    const hmrcErrors = [
      { code: "RULE_START_DATE_AFTER_TAX_YEAR_END", message: "The start date is after the tax year ends" },
      { code: "RULE_NOT_IN_OUR_LIST", message: "The value is not valid" },
    ];
    await show(
      { message: "x", fields: { status: 400, body: { hmrcResponseCode: 400, responseBody: { code: "INVALID", errors: hmrcErrors } } } },
      "hmrc",
    );
    await expect(errors).toHaveText([own, "The value is not valid (RULE_NOT_IN_OUR_LIST)"]);
    await expect(errors.nth(0)).not.toHaveAttribute("lang", /.*/);
    await expect(errors.nth(1)).toHaveAttribute("lang", "en");
    await expectNoViolations(page, "#failureDetail");

    const refused = { status: 400, body: { message: "The year is missing" } };
    await show({ message: "The year is missing", fields: refused }, "companiesHouse");
    await expect(errors).toHaveAttribute("lang", "en");
    await show({ message: "Our words. The year is missing", fields: { ...refused, service: "hmrc" } }, "hmrc");
    await expect(errors).toHaveText(["Our words. The year is missing"]);
    await expect(errors).not.toHaveAttribute("lang", /.*/);
  });

  test(`the technical detail of failed accounts is marked as English, except in Submit's own words, ${language}`, async ({ page }) => {
    await openPage(page, "companies-house/fileMicroEntityAccounts.html");
    const show = (message, fields) =>
      page.evaluate(
        async ({ message, fields }) => {
          const module = await import("/lib/accounts-filing-failure.js");
          module.showAccountsFailure(document, Object.assign(new Error(message), fields), module.ACCOUNTS_FAILURE_STAGES.filing);
          document.querySelector("#failureDetail details").open = true;
        },
        { message, fields },
      );
    const technical = page.locator("#failureDetail [data-part=technical] p");
    await show("Internal server error", { status: 500, body: { message: "Internal server error" } });
    await expect(technical).toHaveAttribute("lang", "en");
    await expectNoViolations(page, "#failureDetail");
    await show("No answer that this page can read", { status: 502, notJson: true });
    await expect(technical).not.toHaveAttribute("lang", /.*/);
  });

  test(`the messages of a tax calculation mark HMRC's own words as English, ${language}`, async ({ page }) => {
    await openPage(page, "hmrc/itsa/taxCalculation.html");
    await page.waitForFunction(() => typeof window.displayCalculation === "function");
    await page.evaluate(() => {
      document.getElementById("calculationResults").style.display = "block";
      const messages = { errors: [{ id: "C1", text: "The income is missing" }], warnings: [], info: [] };
      window.displayCalculation({ metadata: {}, messages }, "AB123456C", "2023-24", "in-year");
    });
    const line = page.locator("#calculationMessagesList li");
    await expect(line).toHaveText("C1: The income is missing");
    await expect(line.locator('[lang="en"]')).toHaveText("The income is missing");
    await expect(page.locator("#calculationMessagesList li[lang]")).toHaveCount(0);
    await expectNoViolations(page, "#calculationMessagesList");
  });

  const openTaxReturn = async (page, submission) => {
    await page.addInitScript((choice) => localStorage.setItem("siteLanguage", choice), language);
    await openForm(page, [], submission, { pageUrl: PAGE_URL.replace("/companies-house/", `/${words.site}companies-house/`) });
  };

  test(`accounts rejected before a Company Tax Return mark the reason as English, ${language}`, async ({ page }) => {
    test.setTimeout(180_000);
    await openTaxReturn(page, { requests: [], status: 200, body: {} });
    await page.route("**/api/v1/companies-house/accounts", (route) =>
      route.fulfill({ json: { submissionNumber: "00001A", pollIntervalSeconds: 0 } }),
    );
    await page.route("**/api/v1/companies-house/accounts/00001A", (route) =>
      route.fulfill({ json: { statusCode: "REJECT", submissionNumber: "00001A", rejections: [REASON, NOT_RECEIVED] } }),
    );
    await dropBook(page);
    await completeTheAnswersTheBookLeaves(page);
    await page.locator("#sendToBoth").check();
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    await page.locator("#companyAuthCode").fill("ABC123");
    await sendBoth(page);
    await expect(page.locator("#companiesHouseErrors")).toBeVisible({ timeout: 30_000 });
    await expectReasonThenOwnSentence(page.locator("#companiesHouseErrors li"), words.ownSentence);
    await expectNoViolations(page, "#companiesHouseErrors");
  });

  test(`the refused second return of a long period marks HMRC's own words alone as English, ${language}`, async ({ page }) => {
    test.setTimeout(180_000);
    await openTaxReturn(page, longSubmission({ secondOutcome: "REJECT" }));
    await typeLongForm(page);
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    await sendBoth(page);
    const line = page.locator("#returnErrors li");
    const text = "Check that Box 435 agrees with the result of the computation of marginal relief";
    await expect(line).toHaveText(`${words.error} 9043: ${text}`, { timeout: 30_000 });
    await expect(line.locator('[lang="en"]')).toHaveText(text);
    await expect(page.locator("#returnErrors li[lang]")).toHaveCount(0);
    await expectNoViolations(page, "#returnErrors");
  });
}
