// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/fileCompanyTaxReturn.form.browser.test.js
// The Company Tax Return form: its questions and notes, the figures that it works out, its folds, and the books, accounts
// documents, earlier returns and practice clients that fill it.

import { test, expect } from "@playwright/test";
import { openFoldsAround } from "./ct600Folds.js";
import { serveSiteStyles } from "./hmrcFieldTableAssets.js";
import { pageScrollsSideways, recordScreenshotPath } from "./submissionRecordAssets.js";
import fs from "fs";
import path from "path";
import JSZip from "jszip";
import { canonicalBookToml, canonicalLinesJsonl } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-canonical.js";
import { sampleBook } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-sample-book.js";
import { stampV5 } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-v5.js";
import { loadTaxDataForBook } from "@diy-accounting-uk/diya-gl/dist/app/lib/product-workbook.js";
import { buildAccountsIxbrl, extractAndValidateAccountsParameters } from "@app/functions/companies-house/companiesHouseAccountsPost.js";
import { CT600_FORM_FIELDS } from "../public/lib/ct600-fields.js";
import {
  ACCOUNTS_TEXT_FIELDS,
  FIXED_ASSET_CLASSES,
  FIXED_ASSET_FIELDS,
  accountAmountIds,
  noteId,
} from "../public/lib/company-accounts-fields.js";
import { registerCompany } from "@app/http-simulator/fixtures/register.js";
import {
  PAGE_URL,
  PUBLIC_ROOT,
  LOAN_BOOK_DIRECTORY,
  zippedPrecisionCodeBook,
  serveRealSite,
  openForm,
  dropBook,
  completeTheAnswersTheBookLeaves,
  savedDraft,
} from "./companyTaxReturnForm.js";
import { answerTradeOfPreviousPeriod, filledFormValues, reachReview, workedBoxPounds } from "./companyTaxReturnSteps.js";

const PRACTICE_NAME = registerCompany("00000009").name;

const OTHER_COMPANY_NUMBER = registerCompany("00000003").number;

const OPTIONAL_CREDITOR_LINES = ["BankLoansOverdrafts", "TaxationSocialSecurity", "BankLoansAfterOneYear"];

test.describe("File Company Tax Return page", () => {
  let pageHtml;

  test.beforeAll(() => {
    pageHtml = fs.readFileSync(path.join(process.cwd(), "web/public/companies-house/fileCompanyTaxReturn.html"), "utf-8");
  });

  async function loadReviewView(page) {
    const html = pageHtml.replace("<head>", '<head><base href="http://localhost:3000/companies-house/">');
    await page.route("**/fileCompanyTaxReturn.html*", (route) => route.fulfill({ status: 200, contentType: "text/html", body: html }));
    await page.route("**/*.js", (route) => route.fulfill({ status: 200, contentType: "application/javascript", body: "" }));
    await serveSiteStyles(page);
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      document.getElementById("companyView").style.display = "none";
      document.getElementById("previewView").style.display = "block";
      document.getElementById("previewIxbrl").textContent = `<html>${"<ix:nonFraction>1</ix:nonFraction>".repeat(400)}</html>`;
    });
  }

  test("hides the raw iXBRL source without developer mode", async ({ page }) => {
    await loadReviewView(page);
    await expect(page.locator("#previewIxbrl")).toBeHidden();
  });

  test("shows the raw iXBRL source inside the card with developer mode", async ({ page }) => {
    await loadReviewView(page);
    await page.evaluate(() => document.body.classList.add("developer-mode"));
    const source = page.locator("#previewIxbrl");
    await expect(source).toBeVisible();
    const fits = await page.evaluate(() => {
      const pre = document.getElementById("previewIxbrl");
      const card = document.getElementById("previewView");
      return pre.getBoundingClientRect().right <= card.getBoundingClientRect().right + 1;
    });
    expect(fits).toBe(true);
  });

  test("renders the password input as wide as the text input", async ({ page }) => {
    await loadReviewView(page);
    const widths = await page.evaluate(() => ({
      text: document.getElementById("gatewayUserId").getBoundingClientRect().width,
      password: document.getElementById("gatewayPassword").getBoundingClientRect().width,
    }));
    expect(widths.text).toBeGreaterThan(100);
    expect(widths.password).toBe(widths.text);
  });

  test("states which Company Tax Returns Submit files and does not file, outside the sign-in view, and links HMRC's software list", async ({
    page,
  }) => {
    await loadReviewView(page);
    const scope = page.locator("#ct600Scope");
    await expect(scope).toBeVisible();
    expect(await scope.evaluate((element) => element.closest("[data-requires-sign-in]"))).toBeNull();
    await scope.locator("> summary").click();
    await expect(scope).toHaveAttribute("open", "");
    await expect(scope.getByRole("heading", { name: "Submit files", exact: true })).toBeVisible();
    await expect(scope.getByRole("heading", { name: "Submit does not file", exact: true })).toBeVisible();
    await expect(
      scope.getByText("A supplementary page other than CT600A (CT600B to CT600P), or a claim, election or statement sent as a PDF."),
    ).toBeVisible();
    await expect(scope.getByRole("link", { name: "software from HMRC's list" })).toHaveAttribute(
      "href",
      "https://www.gov.uk/government/publications/corporation-tax-commercial-software-suppliers/corporation-tax-commercial-software-suppliers",
    );
  });

  test("links the Company Tax Return guide and the CT600 form in a new tab", async ({ page }) => {
    await loadReviewView(page);
    for (const id of ["companyTaxReturnGuideLink", "ct600FormLink"]) {
      const link = page.locator(`#${id}`);
      await expect(link).toHaveAttribute("target", "_blank");
      await expect(link).toHaveAttribute("rel", "noopener");
    }
  });
});

test.describe("File Company Tax Return entry form", () => {
  test("a standard wording choice replaces another standard wording and never the person's own text", async ({ page }) => {
    await openForm(page);
    const status = page.locator("#declarantStatus");
    const choices = page.locator('[data-standard-wording-for="declarantStatus"] button');
    await expect(choices).toHaveText(["Director", "Company secretary", "Authorised agent"]);
    await expect(status).toHaveValue("Director");
    await choices.nth(1).click();
    await expect(status).toHaveValue("Company secretary");
    await status.fill("Finance director");
    await choices.nth(0).click();
    await expect(status).toHaveValue("Finance director");
    await expect(page.locator('[data-standard-wording-for="declarantStatus"] .standard-wording-note')).toHaveText(
      "This box has your own text. Clear it to use standard wording.",
    );
  });

  test("a book that fills one field says so in the singular, in English and Welsh", async ({ page }) => {
    for (const [prefix, sentence] of [
      ["", "Filled 1 field from precision-code.diya-gl.zip for the period"],
      ["/cy", "Llenwyd 1 maes o precision-code.diya-gl.zip ar gyfer y cyfnod"],
    ]) {
      await serveRealSite(page, [], { requests: [], status: 409, body: {} });
      // The form's entries cut to the period start alone, so the fill counts one field.
      await page.route("**/lib/ct600-fields.js", async (route) => {
        const source = fs.readFileSync(path.join(process.cwd(), "web/public/lib/ct600-fields.js"), "utf-8");
        const body = source.replace(
          "export function formEntriesFromBook(",
          'export function formEntriesFromBook(figures) {\n  return [["periodStart", figures.periodStart]];\n}\nfunction allFormEntriesFromBook(',
        );
        await route.fulfill({ status: 200, contentType: "application/javascript", body });
      });
      if (prefix) await page.addInitScript(() => localStorage.setItem("siteLanguage", "cy"));
      await page.goto(PAGE_URL.replace("/companies-house/", `${prefix}/companies-house/`), { waitUntil: "domcontentloaded" });
      await page.locator("#companyNumber").fill("00000007");
      await page.locator("#companyLookupBtn").click();
      await expect(page.locator("#formView")).toBeVisible();
      await page.locator("#booksImportFile").setInputFiles({
        name: "precision-code.diya-gl.zip",
        mimeType: "application/zip",
        buffer: await zippedPrecisionCodeBook(),
      });
      await expect(page.locator("#booksImportStatus")).toContainText(sentence, { timeout: 60_000 });
      await page.unrouteAll({ behavior: "ignoreErrors" });
    }
  });

  test("the pasted book export, its file input and the accounts-in-the-book radio are gone", async ({ page }) => {
    await openForm(page);
    await expect(page.locator("#bookExport")).toHaveCount(0);
    await expect(page.locator("#bookExportFile")).toHaveCount(0);
    await expect(page.locator("#accountsSourceBook")).toHaveCount(0);
    await expect(page.locator("#booksImportDrop")).toBeVisible();
  });

  test("the loans question adds, shows and removes a row for each participator", async ({ page }) => {
    await openForm(page);
    await dropBook(page);
    await expect(page.locator("#loansDetail")).toBeHidden();
    await page.locator("#loansMadeYes").check();
    await expect(page.locator("#loansDetail")).toBeVisible();
    await expect(page.locator("#loanName1")).toBeVisible();
    await page.locator("#addLoanBtn").click();
    await expect(page.locator("#loanName2")).toBeVisible();
    await page.locator("#loanName2").fill("David Brown");
    await page.locator("#repaidSinceYes").check();
    await expect(page.locator("#repaymentName1")).toBeVisible();
    await expect(page.locator("#repaymentName1 option")).toHaveText(["Choose a participator", "David Brown"]);
    await page.locator('[data-loan-row="2"] button[data-remove="loan"]').click();
    await expect(page.locator("#loanName2")).toHaveCount(0);
    await page.locator('[data-repayment-row="1"] button[data-remove="repayment"]').click();
    await expect(page.locator("#repaymentName1")).toHaveCount(0);
  });

  test("a box field's label ends with its box in brackets, its note links the guide, and its spreadsheet cell opens from a closed disclosure", async ({
    page,
  }) => {
    await openForm(page);
    await expect(page.locator('label[for="nonTradingLoanRelationshipCredits"]')).toHaveText(/ \(box 170\)$/);
    const link = page.locator("#nonTradingLoanRelationshipCredits-hint a");
    await expect(link).toHaveText("Company Tax Return guide");
    await expect(link).toHaveAttribute("href", /the-company-tax-return-guide#/);
    const disclosure = page.locator("#nonTradingLoanRelationshipCredits-source");
    await expect(disclosure.locator("summary")).toHaveText("In DIY Accounting's spreadsheets");
    await expect(disclosure).not.toHaveAttribute("open", "");
    await expect(disclosure.locator("dl")).toBeHidden();
    await disclosure.locator("summary").click();
    await expect(disclosure).toHaveAttribute("open", "");
    await expect(disclosure.locator("dl")).toContainText("Financialaccounts.xlsx");
    await expect(disclosure.locator("dl")).toContainText("CorporationTax");
    await expect(disclosure.locator("dl")).toContainText("K24");
    await expect(disclosure.locator("dl")).toContainText("Add gross bank interest received");
    const image = disclosure.locator("img");
    await expect(image).toHaveAttribute("src", "/images/ct600-sources/CorporationTax-K24.webp");
    await expect(image).toHaveAttribute("alt", "The CorporationTax sheet at cell K24");
    await expect(image).toHaveAttribute("loading", "lazy");
  });

  test("a field with no box carries its reference after the label and links the source of its term, or has neither", async ({ page }) => {
    await openForm(page);
    await expect(page.locator('label[for="tradeName"]')).toHaveText("Trade name");
    await expect(page.locator("#tradeName-hint a")).toHaveCount(0);
    await expect(page.locator("#tradeName-source")).toContainText("E8");
    await expect(page.locator('label[for="includeComparatives"]')).toHaveText("Include last year's figures (Schedule 1 paragraph 7)");
    await expect(page.locator("#includeComparatives-hint a")).toHaveAttribute(
      "href",
      "https://www.legislation.gov.uk/uksi/2008/409/schedule/1/paragraph/7",
    );
    await expect(page.locator('label[for="includeFixedAssetNote"]')).toHaveText(
      "Include the tangible fixed assets note (Schedule 1 paragraph 48)",
    );
    await expect(page.locator("#includeFixedAssetNote-source")).toBeAttached();
  });

  test("the page's own questions carry their reference after the question and carry their note", async ({ page }) => {
    await openForm(page);
    await expect(page.locator("#sendTo")).toHaveText("Where are you sending these accounts?");
    await expect(page.locator("#sendTo-hint")).toBeVisible();
    await expect(page.locator("#sendTo-hint a")).toHaveCount(0);
    await expect(page.locator("#companiesHouseCopy")).toHaveText("Which copy goes to Companies House? (Companies Act section 444)");
    await expect(page.locator("#companiesHouseCopy-hint a")).toHaveAttribute(
      "href",
      "https://www.legislation.gov.uk/ukpga/2006/46/section/444",
    );
    await expect(page.locator("#companiesHouseCopy-source")).toBeAttached();
    await expect(page.locator("#accountsRegime")).toHaveText(
      "Which accounts does the company prepare? (Companies Act sections 381 and 384A)",
    );
    await expect(page.locator("#accountsRegime-hint a")).toHaveText([
      "Companies Act 2006, section 381",
      "Companies Act 2006, section 384A",
    ]);
    await expect(page.locator("#accountsRegime-source")).toContainText("The spreadsheets have no cell for this.");
    await expect(page.locator("#firstPeriodStart")).toHaveText(
      "Does the first accounting period start on the first day of the accounts? (box 30)",
    );
    await expect(page.locator("#firstPeriodStart-hint a")).toHaveText("Company Tax Return guide");
    await page.locator("#periodStart").fill("2025-01-01");
    await page.locator("#periodEnd").fill("2026-03-31");
    await page.locator("#periodEnd").dispatchEvent("change");
    await expect(page.locator("#firstPeriodStart")).toHaveText(/^Does the first accounting period start on 1 January 2025\? \(box 30\)$/);
  });

  test("each accounts line shows its format item, its note and both years' cells, and a sum names every cell", async ({ page }) => {
    await openForm(page);
    const turnover = page.locator("tr", { has: page.locator("#currentTurnover") });
    await expect(turnover.locator("th")).toHaveText("Turnover (Profit and loss item 1)");
    await expect(page.locator("#currentTurnover")).toHaveAttribute("aria-describedby", "currentTurnover-hint");
    await expect(page.locator("#priorTurnover")).toHaveAttribute("aria-describedby", "currentTurnover-hint");
    const description = await page
      .locator("#priorTurnover")
      .evaluate((input) => document.getElementById(input.getAttribute("aria-describedby")).textContent);
    expect(description).toContain("Sales of goods and services in the period");
    await expect(page.locator("#currentTurnover-hint a")).toHaveText("The accounts regulations, Schedule 1");
    const disclosure = page.locator("#currentTurnover-source");
    await expect(disclosure).not.toHaveAttribute("open", "");
    await disclosure.locator("summary").click();
    await expect(disclosure.locator("dl")).toContainText("This year");
    await expect(disclosure.locator("dl")).toContainText("F9");
    await expect(disclosure.locator("dl")).toContainText("Last year");
    await expect(disclosure.locator("dl")).toContainText("B9");
    await expect(disclosure.locator("img")).toHaveCount(2);
    await expect(disclosure.locator("img").first()).toHaveAttribute("src", "/images/ct600-sources/PubPandL-F9.webp");
    await expect(disclosure.locator("img").last()).toHaveAttribute("src", "/images/ct600-sources/PubPandL-B9.webp");

    const reserve = page.locator("#currentProfitAndLossAccount-source");
    await reserve.locator("summary").click();
    await expect(reserve.locator("dl")).toContainText("F37 + F38 (worked from these cells)");
    await expect(reserve.locator("img")).toHaveCount(4);
  });

  test("a loan row's fields carry their CT600A box after the label and carry the note and the disclosure", async ({ page }) => {
    await openForm(page);
    await page.locator("#loansMadeYes").check();
    await expect(page.locator('label[for="loanName1"]')).toHaveText("Name of participator or associate (CT600A A10)");
    await expect(page.locator("#loanName1-hint a")).toHaveText("CT600A guide");
    const disclosure = page.locator("#loanAmount1-source");
    await expect(disclosure).not.toHaveAttribute("open", "");
    await disclosure.locator("summary").click();
    await expect(disclosure.locator("dl")).toContainText("PubBalSht!E29 − OpenAccounts!E30 (worked from these cells)");
    await expect(disclosure.locator("img")).toHaveCount(2);
    await expect(page.locator("#loanRate1-source")).toContainText("The spreadsheets have no cell for this.");
  });

  test("a loan row's errors wait until its field is left or the return is previewed, not the Yes answer", async ({ page }) => {
    await openForm(page);
    await dropBook(page);
    await page.locator("#loansMadeYes").check();
    await expect(page.locator("#loanName1")).toBeVisible();
    await expect(page.locator("#loansMade-error")).toHaveCount(0);
    await expect(page.locator("#loanName1-error")).toHaveCount(0);
    await expect(page.locator("#loanAmount1-error")).toHaveCount(0);

    await page.locator("#loanName1").focus();
    await page.locator("#loanAmount1").focus();
    await expect(page.locator("#loanName1-error")).toContainText("Enter the participator's name, 2 to 56 characters");
    await expect(page.locator("#loanAmount1-error")).toHaveCount(0);
    await expect(page.locator("#loansMade-error")).toHaveCount(0);

    await page.locator("#loanName1").fill("Carol Smith");
    await page.locator("#previewBtn").click();
    await expect(page.locator("#loanName1-error")).toHaveCount(0);
    await expect(page.locator("#loanAmount1-error")).toContainText("Enter the amount still owed in whole pounds, above 0");
    await expect(page.locator("#loansMade-error")).toHaveCount(0);
  });

  test("the loan and repayment buttons are styled as the page's secondary buttons", async ({ page }) => {
    await openForm(page);
    await dropBook(page);
    await page.locator("#loansMadeYes").check();
    await page.locator("#addLoanBtn").click();
    await page.locator("#repaidSinceYes").check();
    for (const button of [
      page.locator("#addLoanBtn"),
      page.locator('[data-loan-row="2"] button[data-remove="loan"]'),
      page.locator("#addRepaymentBtn"),
      page.locator('[data-repayment-row="1"] button[data-remove="repayment"]'),
    ]) {
      await expect(button).toHaveClass(/(^| )secondary-button( |$)/);
      await expect(button).toHaveCSS("border-top-style", "solid");
    }
    expect(await page.locator("#addLoanBtn").evaluate((node) => node.getBoundingClientRect().height)).toBeGreaterThanOrEqual(
      await page.locator("#backToFormBtn").evaluate((node) => parseFloat(getComputedStyle(node).minHeight)),
    );
  });

  test("a book with an overdrawn director's loan account opens the loans question at Yes with the amount and works the tax", async ({
    page,
  }) => {
    await openForm(page);
    await dropBook(page, { directory: LOAN_BOOK_DIRECTORY });
    await expect(page.locator("#loansMadeYes")).toBeChecked();
    await expect(page.locator("#loansBookNote")).toContainText("overdrawn by £12,000 at the end and £0 at the start");
    await expect(page.locator("#loanName1")).toHaveValue("Carol Smith");
    await expect(page.locator("#loanAmount1")).toHaveValue("12000");
    await expect(page.locator("#workedTax")).toContainText("Box 480");
    await expect(page.locator("#workedLoanTax")).toContainText("£4,050");
    await expect(page.locator("#workedTax")).toContainText("Section 455 rate for Carol Smith");
    await expect(page.locator("#workedTax")).toContainText("33.75%");
    await page.locator("#loanRate1").fill("35.75");
    await expect(page.locator("#workedLoanTax")).toContainText("£4,290");
    await expect(page.locator("#workedTax")).toContainText("the rate you entered");
  });

  test("a repayment dated after today shows its error under its own date field", async ({ page }) => {
    await openForm(page);
    await dropBook(page, { directory: LOAN_BOOK_DIRECTORY });
    await page.locator("#repaidSinceYes").check();
    await page.locator("#repaymentName1").selectOption("Carol Smith");
    await page.locator("#repaymentDate1").fill("2999-01-01");
    await page.locator("#repaymentDate1").blur();
    await expect(page.locator("#repaymentDate1-error")).toContainText("after today");
    await page.locator("#repaymentDate1").fill("2026-06-30");
    await page.locator("#repaymentRepaid1").fill("2000");
    await page.locator("#repaymentRepaid1").blur();
    await expect(page.locator("#repaymentDate1-error")).toHaveCount(0);
    await expect(page.locator("#workedLoanTax")).toContainText("£3,375");
  });

  for (const [season, now, today, tomorrow] of [
    ["summer time, when it is still the day before in UTC", "2026-06-30T23:30:00Z", "2026-07-01", "2026-07-02"],
    ["winter", "2026-12-15T00:30:00Z", "2026-12-15", "2026-12-16"],
  ]) {
    test(`at half past midnight in ${season}, a repayment dated today counts and one dated tomorrow does not`, async ({ page }) => {
      // Playwright's own clock replaces the Date class, which the reader of DIYA-GL books extends.
      await page.addInitScript((time) => {
        const RealDate = Date;
        window.Date = class extends RealDate {
          constructor(...parts) {
            super(...(parts.length > 0 ? parts : [time]));
          }
          static now() {
            return time;
          }
        };
      }, Date.parse(now));
      await openForm(page);
      await dropBook(page, { directory: LOAN_BOOK_DIRECTORY });
      await page.locator("#repaidSinceYes").check();
      await page.locator("#repaymentName1").selectOption("Carol Smith");
      await page.locator("#repaymentRepaid1").fill("2000");
      await page.locator("#repaymentDate1").fill(tomorrow);
      await page.locator("#repaymentDate1").blur();
      await expect(page.locator("#repaymentDate1-error")).toContainText("after today");
      await page.locator("#repaymentDate1").fill(today);
      await page.locator("#repaymentDate1").blur();
      await expect(page.locator("#repaymentDate1-error")).toHaveCount(0);
      await expect(page.locator("#workedLoanTax")).toContainText("£3,375");
    });
  }

  test("a dropped precision-code-ltd zip fills every field the book supplies and works the tax", async ({ page }) => {
    await openForm(page);
    // The accounts lines and the employees count start at 0; blanked, a value after the drop is the book's.
    await page.evaluate(() => {
      for (const input of document.querySelectorAll("#formSections input")) if (input.defaultValue === "0") input.value = "";
      document.getElementById("associatedCompanies").value = "2";
    });
    await dropBook(page);

    const supplied = [
      "periodStart",
      "periodEnd",
      "tradeName",
      "principalActivity",
      "accountingPolicies",
      "directors",
      "averageEmployees",
      "directorName",
      "declarantName",
      "declarantStatus",
      ...CT600_FORM_FIELDS.filter((field) => ["whole-pounds", "pounds-and-pence"].includes(field.type) && !field.optional).map((f) => f.id),
      ...accountAmountIds().filter((id) => id.startsWith("current") && !OPTIONAL_CREDITOR_LINES.some((line) => id.endsWith(line))),
      ...FIXED_ASSET_CLASSES.flatMap(({ id: className }) => FIXED_ASSET_FIELDS.map(({ id: field }) => noteId(className, field))),
      ...ACCOUNTS_TEXT_FIELDS.map((field) => field.id).filter(
        (id) => !id.startsWith("directorsAdvance") && !["directorDateApproved", "averageEmployeesPriorYear"].includes(id),
      ),
    ];
    for (const id of new Set(supplied)) {
      await expect(page.locator(`#${id}`), id).not.toHaveValue("");
    }
    await expect(page.locator("#periodStart")).toHaveValue("2025-04-01");
    await expect(page.locator("#periodEnd")).toHaveValue("2026-03-31");
    await expect(page.locator("#currentTurnover")).toHaveValue("339200");
    await expect(page.locator("#directorDateApproved"), "a book holds no approval date").toHaveValue("");
    await expect(page.locator("#averageEmployeesPriorYear"), "this book states no previous year").toHaveValue("");
    await expect(page.locator("#associatedCompanies"), "the book leaves the number the person typed").toHaveValue("2");
    await expect(page.locator("#includeFixedAssetNote")).toBeChecked();
    await expect(page.locator("#fixedAssetNoteFields")).toBeVisible();
    await expect(page.locator("#workedTax")).toContainText("Box 440");
    await expect(page.locator("#workedTax")).toContainText("Box 155");
    await expect(page.locator("#workedTax")).toContainText("9198");
    await expect(page.locator("[aria-invalid=true]")).toHaveCount(0);
  });

  test("a section a published video shows has a closed Watch this part that loads the player at its second", async ({ page }) => {
    await serveRealSite(page);
    const list = JSON.parse(fs.readFileSync(path.join(process.cwd(), "web/public/videos/publish.json"), "utf8"));
    for (const video of list.videos) delete video.sections;
    const typed = list.videos.find((video) => video.id === "file-company-tax-return-typed");
    typed.sections = { "section-allowances": 83 };
    await page.route("**/videos/publish.json", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(list) }),
    );
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });
    await page.locator("#companyNumber").fill("00000007");
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#formView")).toBeVisible();

    const panel = page.locator("#section-allowances > details.section-video");
    await expect(panel.locator("summary")).toHaveText("Watch this part");
    await expect(panel).not.toHaveAttribute("open", "");
    await expect(panel.locator("iframe")).toHaveCount(0);
    await expect(page.locator("#section-company > details.section-video")).toHaveCount(0);
    await panel.locator("summary").click();
    await expect(panel.locator("iframe")).toHaveAttribute("src", `https://www.youtube-nocookie.com/embed/${typed.videoId}?start=83`);
    await expect(panel.locator("a.section-video__link")).toHaveText("Watch from 1:23");
    await expect(panel.locator("a.section-video__link")).toHaveAttribute("href", `https://youtu.be/${typed.videoId}?t=83`);
  });

  test("a printed form leaves out the Watch this part panels", async ({ page }) => {
    await serveRealSite(page);
    const list = JSON.parse(fs.readFileSync(path.join(process.cwd(), "web/public/videos/publish.json"), "utf8"));
    list.videos.find((video) => video.id === "file-company-tax-return-typed").sections = { "section-allowances": 83 };
    await page.route("**/videos/publish.json", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(list) }),
    );
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });
    await page.locator("#companyNumber").fill("00000007");
    await page.locator("#companyLookupBtn").click();
    const panel = page.locator("#section-allowances > details.section-video");
    await expect(panel).toBeVisible();
    await panel.locator("summary").click();
    await page.emulateMedia({ media: "print" });
    await expect(panel).toBeHidden();
    await page.emulateMedia({ media: "screen" });
    await expect(panel).toBeVisible();
  });

  test("on a blank form the less used blocks are folded and say All 0, and income and reliefs opens with boxes 515 and 305", async ({
    page,
  }) => {
    await openForm(page);
    for (const id of ["foldAllowances", "foldAllowanceClass1", "foldTradingLosses", "foldOtherIncome", "foldOwnWorking"]) {
      await expect(page.locator(`#${id}`)).not.toHaveAttribute("open", "");
    }
    await expect(page.locator("#foldAllowances > summary")).toHaveText("Capital allowances, All 0");
    await expect(page.locator("#foldTradingLosses > summary")).toHaveText("Trading losses, All 0");
    await expect(page.locator("#annualInvestmentAllowance")).toBeHidden();
    await expect(page.locator("#incomeTaxDeducted")).toBeVisible();
    const order = await page.evaluate(() =>
      ["#incomeTaxDeducted", "#donationsPaidGroup", "#foldTradingLosses", "#foldOtherIncome"].map((selector) =>
        [...document.querySelectorAll("#section-reliefs *")].indexOf(document.querySelector(selector)),
      ),
    );
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((first, second) => first - second)).toEqual(order);
    await expect(page.locator("#taxAlreadyPaid")).toBeVisible();
  });

  test("a fold opens itself when a book fills a box inside it, and says how many it holds", async ({ page }) => {
    await openForm(page);
    await dropBook(page);
    await expect(page.locator("#foldAllowances")).toHaveAttribute("open", "");
    await expect(page.locator("#foldAllowanceClass1")).toHaveAttribute("open", "");
    await expect(page.locator("#annualInvestmentAllowance")).toBeVisible();
    await expect(page.locator("#foldAllowances > summary .form-fold__count")).toHaveText(/^\d+ answered$/);
    await expect(page.locator("#foldOtherIncome")).not.toHaveAttribute("open", "");
  });

  test("a fold opens when a fill writes a box inside it, and a fold the reader closed stays closed across a later change", async ({
    page,
  }) => {
    await openForm(page);
    await expect(page.locator("#foldTradingLosses")).not.toHaveAttribute("open", "");
    // The book, iXBRL and receipt fills all write the form through applyFormEntries.
    await page.evaluate(async () => {
      const { applyFormEntries } = await import("/lib/ct600-fields.js");
      applyFormEntries([["lossesBroughtForward", "5000"]]);
    });
    await expect(page.locator("#foldTradingLosses")).toHaveAttribute("open", "");
    await expect(page.locator("#foldTradingLosses > summary")).toHaveText("Trading losses, 1 answered");
    await page.locator("#foldTradingLosses > summary").click();
    await expect(page.locator("#foldTradingLosses")).not.toHaveAttribute("open", "");
    await page.locator("#utr").fill("8596148860");
    await page.locator("#utr").blur();
    await expect(page.locator("#foldTradingLosses")).not.toHaveAttribute("open", "");
  });

  test("typing into a fold counts a figure written as 0 as no answer, and opens the fold on a real one", async ({ page }) => {
    await openForm(page);
    await openFoldsAround(page, "frankedInvestmentIncome");
    const summary = page.locator("#foldOtherIncome > summary");
    for (const zero of ["0.00", "£0", "0,000"]) {
      await page.locator("#frankedInvestmentIncome").fill(zero);
      await expect(summary).toHaveText("Other income, All 0");
    }
    await summary.click();
    await page.evaluate(() => {
      const box = document.getElementById("frankedInvestmentIncome");
      box.value = "1,000";
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(page.locator("#foldOtherIncome")).toHaveAttribute("open", "");
    await expect(summary).toHaveText("Other income, 1 answered");
  });

  test("a fold closed over a box that shows a problem opens again at the next change", async ({ page }) => {
    await openForm(page);
    await dropBook(page);
    await completeTheAnswersTheBookLeaves(page);
    const own = (await workedBoxPounds(page, 440)) + 100;
    await openFoldsAround(page, "ownCorporationTax");
    await page.locator("#ownCorporationTax").fill(String(own));
    await page.locator("#foldOwnWorking > summary").click();
    await expect(page.locator("#foldOwnWorking")).not.toHaveAttribute("open", "");
    await page.locator("#utr").fill("8596148861");
    await expect(page.locator("#ownCorporationTax-error")).toContainText("disagrees with your own working");
    await expect(page.locator("#foldOwnWorking")).toHaveAttribute("open", "");
  });

  test("keeps the scope closed as one plain fold line above the form, styled like the page's other disclosures", async ({ page }) => {
    await openForm(page);
    const scope = page.locator("#ct600Scope");
    await expect(scope).not.toHaveAttribute("open", "");
    await expect(scope.getByRole("heading", { name: "Submit files", exact: true })).toBeHidden();
    await page.screenshot({ path: path.join(process.cwd(), "target/browser-test-results/look/ct600-scope-closed.png") });
    const summaryStyle = (locator) =>
      locator.evaluate((summary) => {
        const style = getComputedStyle(summary);
        return { size: style.fontSize, weight: style.fontWeight, colour: style.color, padding: style.padding };
      });
    const video = page.locator("details.section-video > summary").first();
    await expect(video).toBeVisible();
    expect(await summaryStyle(scope.locator("> summary"))).toEqual(await summaryStyle(video));
    const box = await scope.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        height: element.getBoundingClientRect().height,
        summaryHeight: element.querySelector("summary").getBoundingClientRect().height,
        borders: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
        shadow: style.boxShadow,
        background: style.backgroundColor,
      };
    });
    expect(box.borders).toEqual(["0px", "0px", "0px", "0px"]);
    expect(box.shadow).toBe("none");
    expect(box.background).toBe("rgba(0, 0, 0, 0)");
    expect(box.height).toBe(box.summaryHeight);
    expect(box.height).toBeLessThan(40);
  });

  test("an allowance class's title is a heading inside its summary", async ({ page }) => {
    await openForm(page);
    await expect(page.locator("#foldAllowanceClass2 > summary h4")).toHaveText("Main pool");
  });

  test("a 12 month return shows when tax and the return fall due, in the worked tax and the review", async ({ page }) => {
    await reachReview(page);
    const due = page.locator("#singleReviewDue");
    await expect(due).toBeVisible();
    await expect(due).toHaveText("Tax is due on 1 January 2027. The return is due on 31 March 2027.");
    await due.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.cwd(), "target/browser-test-results/look/ct600-review-due.png") });
    const dueStyle = await due.evaluate((element) => ({
      hint: element.classList.contains("hint"),
      weight: getComputedStyle(element).fontWeight,
    }));
    expect(dueStyle).toEqual({ hint: false, weight: "700" });
    const dueTop = await due.evaluate((element) => element.getBoundingClientRect().top);
    const answersTop = await page.locator("#reviewAnswers").evaluate((element) => element.getBoundingClientRect().top);
    expect(dueTop).toBeLessThan(answersTop);
    const taxDue = page.locator("#workedTaxRows .worked-tax__row", { hasText: "Tax due" });
    const returnDue = page.locator("#workedTaxRows .worked-tax__row", { hasText: "Return due" });
    await expect(taxDue.locator("dd").first()).toHaveText("1 January 2027");
    await expect(taxDue).toContainText("The day after nine months from the end of this accounting period");
    await expect(returnDue.locator("dd").first()).toHaveText("31 March 2027");
    await expect(returnDue).toContainText("12 months after the end of the accounting period");
  });

  test("a period ending on a day that is not a month end, and a short accounting period, show their own due dates", async ({ page }) => {
    await openForm(page);
    await dropBook(page);
    const taxDue = page.locator("#workedTaxRows .worked-tax__row", { hasText: "Tax due" }).locator("dd").first();
    const returnDue = page.locator("#workedTaxRows .worked-tax__row", { hasText: "Return due" }).locator("dd").first();

    await page.locator("#periodStart").fill("2024-07-01");
    await page.locator("#periodEnd").fill("2025-06-14");
    await expect(taxDue).toHaveText("15 March 2026");
    await expect(returnDue).toHaveText("14 June 2026");

    await page.locator("#periodStart").fill("2025-10-01");
    await page.locator("#periodEnd").fill("2026-02-28");
    await expect(taxDue).toHaveText("1 December 2026");
    await expect(returnDue).toHaveText("28 February 2027");
  });

  test("the worked tax shows boxes 155, 315, 440 and 600 and folds the other rows under How these are worked out", async ({ page }) => {
    await openForm(page);
    await dropBook(page);
    const boxes = await page.locator("#workedTaxRows .worked-tax__row dt").allTextContents();
    expect(boxes.map((text) => text.match(/^Box (\d+):/)?.[1]).filter(Boolean)).toEqual(["155", "315", "440", "600"]);
    const steps = page.locator("#workedTaxSteps details.worked-tax__steps");
    await expect(steps.locator("summary")).toHaveText("How these are worked out");
    await expect(steps).not.toHaveAttribute("open", "");
    await expect(steps.locator(".worked-tax__row", { hasText: "Box 345:" })).toBeHidden();
    await steps.locator("summary").click();
    await expect(steps.locator(".worked-tax__row", { hasText: "Box 345:" })).toBeVisible();
    await page.locator("#utr").fill("8596148860");
    await expect(page.locator("#workedTaxSteps details.worked-tax__steps")).toHaveAttribute("open", "");
  });

  test("the accounts lines of both years start at 0, and the average number of employees starts empty", async ({ page }) => {
    await openForm(page);
    for (const id of ["currentTurnover", "priorTurnover", "currentFixedAssets", "currentCalledUpShareCapital"]) {
      await expect(page.locator(`#${id}`), id).toHaveValue("0");
    }
    await expect(page.locator("#averageEmployees")).toHaveValue("");
    await page.locator("#regimeMicro").check();
    await expect(page.locator("#microCurrentTurnover")).toHaveValue("0");
    await expect(page.locator("#directorsAdvanceMade")).toHaveValue("");
  });

  test("an advance fills the terms with a common arrangement until they are typed, and clears with every amount at 0", async ({ page }) => {
    await openForm(page);
    const terms = page.locator("#directorsAdvanceTerms");
    await openFoldsAround(page, "directorsAdvanceTerms");
    await expect(terms).toHaveValue("");
    await page.locator("#directorsAdvanceMade").fill("500");
    await expect(terms).toHaveValue("Interest free if repaid within 12 months of the year end; unsecured; repayable on demand.");
    await expect(page.locator("#directorsAdvanceTerms-hint").getByRole("link", { name: "Section 413" })).toHaveAttribute(
      "href",
      "https://www.legislation.gov.uk/ukpga/2006/46/section/413",
    );
    await page.locator("#directorsAdvanceMade").fill("0");
    await expect(terms).toHaveValue("");

    await page.locator("#directorsAdvanceMade").fill("500");
    await terms.fill("Interest at 2.25%; unsecured; repaid by 31 December");
    await page.locator("#directorsAdvanceMade").fill("0");
    await expect(terms).toHaveValue("Interest at 2.25%; unsecured; repaid by 31 December");
  });

  test("a worked box has no input and shows its rule", async ({ page }) => {
    await openForm(page);
    await dropBook(page);
    for (const box of [155, 315, 345, 430, 440, 525, 600]) {
      await expect(page.locator("#workedTax")).toContainText(`Box ${box}:`);
    }
    await expect(page.locator("#workedTax")).toContainText("Box 430 is box 345 plus box 395");
    await expect(page.locator("#box440")).toHaveCount(0);
    await expect(page.locator("#workedTax input")).toHaveCount(0);
  });

  async function fillALossPeriod(page) {
    await page.locator("#regimeSmall").check();
    const entries = {
      periodStart: "2025-04-01",
      periodEnd: "2026-03-31",
      currentTurnover: "1000",
      currentCostOfSales: "100",
      currentAdministrativeExpenses: "51000",
      currentInterestReceivable: "0",
      currentTax: "0",
    };
    for (const [id, value] of Object.entries(entries)) {
      await page.locator(`#${id}`).fill(value);
      await page.locator(`#${id}`).blur();
    }
  }

  test("a trading loss is worked into box 780 and carried forward when no claim is made", async ({ page }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await expect(page.locator("#workedTax")).toContainText("Box 780: Losses of trades carried on wholly or partly in the UK");
    await expect(page.locator("#workedTax")).toContainText("Box 780 is the computation's adjusted loss");
    await expect(page.locator("#workedCarriedForward")).toContainText("£50,100");
    await expect(page.locator("#workedCarryBack")).toHaveCount(0);
    await expect(page.locator("#workedTax")).not.toContainText("Box 155:");
  });

  test("a loss in a trade wholly outside the UK goes in box 790", async ({ page }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "lossOutsideUk");
    await page.locator("#claimLossCarriedBack").check();
    await expect(page.locator("#claimLossAgainstTotalProfits")).toBeChecked();
    await page.locator("#lossOutsideUk").check();
    await expect(page.locator("#workedTax")).toContainText("Box 790:");
    await expect(page.locator("#workedTax")).not.toContainText("Box 780:");

    await expect(page.locator("#lossClaims")).toBeHidden();
    await expect(page.locator("#lossOutsideUk-hint")).toContainText(
      "the company cannot claim it against the profits of this period or carry it back (Corporation Tax Act 2010, section 37(5))",
    );
    await expect(page.locator("#lossesBroughtForwardAgainstTotalProfits")).toBeVisible();

    await page.locator("#lossOutsideUk").uncheck();
    await expect(page.locator("#lossClaims")).toBeVisible();
    await expect(page.locator("#claimLossCarriedBack")).not.toBeChecked();
    await expect(page.locator("#claimLossAgainstTotalProfits")).not.toBeChecked();
    await expect(page.locator("#claimLossAgainstTotalProfits")).toBeEnabled();
  });

  test("box 285 asks about the period that made its loss, and refuses the loss beside the box before the rest of the form is answered", async ({
    page,
  }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await page.locator("#utr").fill("");
    await openFoldsAround(page, "nonTradingLoanRelationshipCredits");
    await page.locator("#nonTradingLoanRelationshipCredits").fill("2000");
    await openFoldsAround(page, "lossesBroughtForward");
    const sinceApril2017 = page.locator("#lossBroughtForwardSinceApril2017");
    const outsideUk = page.locator("#lossBroughtForwardOutsideUk");
    await expect(sinceApril2017).toBeHidden();
    await expect(outsideUk).toBeHidden();
    await page.locator("#lossesBroughtForward").fill("5000");
    const claim = page.locator("#lossesBroughtForwardAgainstTotalProfits");
    await claim.fill("1000");
    await claim.blur();
    await expect(sinceApril2017).toBeVisible();
    await expect(outsideUk).toBeVisible();
    for (const [question, words] of [
      ["from April 2017", "Did the period that made the loss begin on or after 1 April 2017? (box 285)"],
      ["outside the UK", "Was the whole trade carried on outside the UK in the period that made the loss? (box 285)"],
    ])
      await expect(page.locator("label, legend, .field-label").filter({ hasText: words }).first(), question).toBeVisible();
    for (const answer of ["SinceApril2017No", "SinceApril2017Yes", "OutsideUkNo", "OutsideUkYes"])
      await expect(page.locator(`#lossBroughtForward${answer}`)).not.toBeChecked();
    const refusal = page.locator("#lossesBroughtForwardAgainstTotalProfits-error");
    await expect(refusal).toHaveCount(0);

    await page.locator("#lossBroughtForwardSinceApril2017No").check();
    await expect(refusal).toContainText("A loss of a period that began before 1 April 2017");
    await page.locator("#lossBroughtForwardSinceApril2017Yes").check();
    await expect(refusal).toHaveCount(0);
    await page.locator("#lossBroughtForwardOutsideUkYes").check();
    await expect(refusal).toContainText("carried on wholly outside the United Kingdom");

    await page.locator("#lossBroughtForwardOutsideUkNo").check();
    await expect(refusal).toHaveCount(0);
    await expect(page.locator('#workedTax [data-box="315"]'), "2,000 of interest less the 1,000 claimed").toContainText("£1,000");
    await page.locator("#lossOutsideUk").check();
    await expect(page.locator("#workedTax"), "the trade moved abroad after the period of the loss").toContainText("Box 790:");
    await expect(page.locator('#workedTax [data-box="315"]')).toContainText("£1,000");

    await claim.fill("0");
    await claim.blur();
    await expect(sinceApril2017).toBeHidden();
    await expect(outsideUk).toBeHidden();
  });

  test("the review waits for the answers about the loss in box 285, and the saved answers keep them", async ({ page }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "nonTradingLoanRelationshipCredits");
    await page.locator("#nonTradingLoanRelationshipCredits").fill("2000");
    await openFoldsAround(page, "lossesBroughtForward");
    await page.locator("#lossesBroughtForward").fill("5000");
    await page.locator("#lossesBroughtForwardAgainstTotalProfits").fill("1000");
    await page.locator("#previewBtn").click();
    await expect(page.locator("#lossBroughtForwardSinceApril2017-error")).toContainText("Say whether the period that made the loss");
    await expect(page.locator("#lossBroughtForwardOutsideUk-error")).toContainText(
      "Say whether the whole trade was carried on outside the UK",
    );
    await page.locator("#lossBroughtForwardSinceApril2017Yes").check();
    await page.locator("#lossBroughtForwardOutsideUkNo").check();
    await expect(page.locator("#lossBroughtForwardSinceApril2017-error")).toHaveCount(0);
    await expect(page.locator("#lossBroughtForwardOutsideUk-error")).toHaveCount(0);

    await expect.poll(async () => (await savedDraft(page))?.values?.lossBroughtForwardOutsideUk).toBe("no");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("#companyNumber").fill("00000007");
    await page.locator("#companyLookupBtn").click();
    await page.locator("#draftRestoreBtn").click();
    await expect(page.locator("#lossBroughtForwardSinceApril2017Yes")).toBeChecked();
    await expect(page.locator("#lossBroughtForwardOutsideUkNo")).toBeChecked();
  });

  for (const width of [1280, 390]) {
    test(`a carry-back claim shows the repayment and the loss left to carry forward at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await openForm(page);
      await fillALossPeriod(page);
      await openFoldsAround(page, "claimLossCarriedBack");
      await page.locator("#claimLossCarriedBack").check();
      await answerTradeOfPreviousPeriod(page);
      await page.locator("#priorPeriodProfitsBeforeDonations").fill("30000");
      await openFoldsAround(page, "priorPeriodProfitsBeforeDonations");
      await page.locator("#priorPeriodProfitsBeforeDonations").blur();
      await expect(page.locator("#lossCarriedBack")).toHaveValue("30000");
      await expect(page.locator("#workedCarryBack")).toContainText("Corporation Tax repayable on the carry-back claim");
      await expect(page.locator("#workedCarryBack")).toContainText("£5,700");
      await expect(page.locator("#workedCarryBack")).toContainText(
        "£30,000 of the loss is set against the period 1 April 2024 to 31 March 2025. After HMRC accepts this return, claim it in an amended return for that period, with the loss in box 275 and box 280 ticked, or in a letter to HMRC.",
      );
      await expect(page.locator("#workedCarryBack"), "the repayment shows with the steps closed").toBeVisible();
      await expect(page.locator("#workedCarriedForward")).toBeVisible();
      await expect(page.locator("#workedCarriedForward")).toContainText("£20,100");
      expect(await pageScrollsSideways(page)).toBe(false);
      const cookieDecline = page.getByRole("button", { name: "Decline" });
      if (await cookieDecline.isVisible()) await cookieDecline.click();
      await page.locator("#workedTax").screenshot({ path: recordScreenshotPath("ct600-loss-carry-back", width) });
    });
  }

  test("a carry-back makes the claim against this period's profits first, and takes all that the previous profits allow", async ({
    page,
  }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "nonTradingLoanRelationshipCredits");
    await page.locator("#nonTradingLoanRelationshipCredits").fill("2000");
    await openFoldsAround(page, "claimLossCarriedBack");
    const claim = page.locator("#claimLossAgainstTotalProfits");
    const carriedBack = page.locator("#lossCarriedBack");
    await expect(carriedBack).toHaveAttribute("readonly", "");
    await page.locator("#claimLossCarriedBack").check();
    await answerTradeOfPreviousPeriod(page);
    await expect(claim).toBeChecked();
    await expect(claim).toBeDisabled();
    await expect(claim, "the claim that the carry-back makes reads as an answer").toHaveCSS("opacity", "1");
    await expect(page.locator("#lossAgainstTotalProfits")).toHaveValue("2000");
    await expect(carriedBack).toHaveValue("0");

    const profits = page.locator("#priorPeriodProfitsBeforeDonations");
    await profits.fill("20000");
    await expect(carriedBack).toHaveValue("20000");
    await profits.fill("£80,000");
    await expect(carriedBack).toHaveValue("50100");
    await expect(page.locator("#workedCarriedForward")).toHaveCount(0);
    await page.locator("#foldTradingLosses").screenshot({ path: recordScreenshotPath("ct600-carry-back-claim", 1280) });

    await page.locator("#claimLossCarriedBack").uncheck();
    await expect(carriedBack).toHaveValue("0");
    await expect(claim).toBeChecked();
    await expect(claim).toBeEnabled();
    await expect(page.locator("#workedCarriedForward")).toContainText("£50,100");
  });

  test("a company whose year ends in December carries a loss back, with its repayment", async ({ page }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await page.locator("#periodStart").fill("2025-01-01");
    await page.locator("#periodEnd").fill("2025-12-31");
    await openFoldsAround(page, "claimLossCarriedBack");
    await page.locator("#claimLossCarriedBack").check();
    await answerTradeOfPreviousPeriod(page);
    await page.locator("#priorPeriodProfitsBeforeDonations").fill("50100");
    await expect(page.locator("#lossCarriedBack")).toHaveValue("50100");
    // 50,100 at 25% less 3/200 of the 199,900 to the upper limit.
    await expect(page.locator("#workedCarryBack")).toContainText("£9,526.50");
    await expect(page.locator("#workedCarryBack")).toContainText("1 January 2024 to 31 December 2024");
  });

  test("the loss goes against the previous period's profits before its donations, and the donations take what is left", async ({
    page,
  }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "claimLossCarriedBack");
    await page.locator("#claimLossCarriedBack").check();
    await answerTradeOfPreviousPeriod(page);
    await page.locator("#priorPeriodProfitsBeforeDonations").fill("52100");
    await page.locator("#priorPeriodDonations").fill("5000");
    await expect(page.locator("#lossCarriedBack")).toHaveValue("50100");
    // 47,100 at 19%, and the donations take the 2,000 that the loss leaves.
    await expect(page.locator("#workedCarryBack")).toContainText("£8,949");
  });

  test("the previous period starts 12 months before this one until another day is typed, and a shorter one names the loss left", async ({
    page,
  }) => {
    await openForm(page);
    await fillALossPeriod(page);
    const start = page.locator("#priorPeriodStart");
    await openFoldsAround(page, "claimLossCarriedBack");
    await expect(start).toHaveValue("");
    await page.locator("#claimLossCarriedBack").check();
    await answerTradeOfPreviousPeriod(page);
    await expect(start).toHaveValue("2024-04-01");
    await page.locator("#periodStart").fill("2025-04-02");
    await expect(start).toHaveValue("2024-04-02");
    await page.locator("#periodStart").fill("2025-04-01");
    await page.locator("#priorPeriodProfitsBeforeDonations").fill("20000");
    const rule = page.locator("#workedCarryBack");
    await expect(rule).toContainText("1 April 2024 to 31 March 2025");
    await expect(rule).not.toContainText("of the loss is left");

    await start.fill("2024-10-01");
    await expect(rule).toContainText("1 October 2024 to 31 March 2025");
    await expect(rule).toContainText("£30,100 of the loss is left. That period is shorter than 12 months");
    await page.locator("#currentTurnover").fill("1001");
    await expect(start, "a typed day stays").toHaveValue("2024-10-01");
    await page.locator("#foldTradingLosses").screenshot({ path: recordScreenshotPath("ct600-carry-back-short-period", 1280) });
    await page.locator("#workedTax").screenshot({ path: recordScreenshotPath("ct600-carry-back-loss-left", 1280) });

    await start.fill("2024-01-01");
    await expect(page.locator("#workedTaxEmpty")).toContainText("The previous period cannot start before 1 April 2024");
  });

  test("the previous period's associated companies are this period's until another number is typed, and give the repayment", async ({
    page,
  }) => {
    await openForm(page);
    await fillALossPeriod(page);
    const now = page.locator("#associatedCompanies");
    const then = page.locator("#priorPeriodAssociatedCompanies");
    const repayment = page.locator("#workedCarryBack");
    await openFoldsAround(page, "claimLossCarriedBack");
    await page.locator("#claimLossCarriedBack").check();
    await answerTradeOfPreviousPeriod(page);
    await page.locator("#priorPeriodProfitsBeforeDonations").fill("80100");
    await now.fill("1");
    await expect(then).toHaveValue("1");
    // 80,100 at 25% less 3/200 of 44,900 is 19,351.50, and 30,000 at 25% less 3/200 of 95,000 is 6,075.
    await expect(repayment).toContainText("£13,276.50");

    await then.fill("");
    await then.pressSequentially("0");
    await expect(then).toHaveValue("0");
    // 80,100 at 25% less 3/200 of 169,900 is 17,476.50, and 30,000 at 19% is 5,700.
    await expect(repayment).toContainText("£11,776.50");
    await now.fill("2");
    await expect(repayment, "the number typed stays").toContainText("£11,776.50");
    await expect(then).toHaveValue("0");
  });

  test("the previous period's franked investment income counts towards the limits of the repayment, and this period's does not", async ({
    page,
  }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "claimLossCarriedBack");
    await page.locator("#claimLossCarriedBack").check();
    await answerTradeOfPreviousPeriod(page);
    await page.locator("#priorPeriodProfitsBeforeDonations").fill("80100");
    const repayment = page.locator("#workedCarryBack");
    await openFoldsAround(page, "frankedInvestmentIncome");
    await page.locator("#frankedInvestmentIncome").fill("150000");
    await expect(repayment).toContainText("£11,776.50");
    await page.locator("#priorPeriodFrankedInvestmentIncome").fill("150000");
    // 80,100 at 25% less 3/200 of 19,900 x 80,100/230,100 is 19,921.09, and 30,000 at 25% less 3/200 of 70,000 x 30,000/180,000 is
    // 7,325.
    await expect(repayment).toContainText("£12,596.09");
    await expect(page.locator("#lossCarriedBack")).toHaveValue("50100");
  });

  test("the tax panel says why a claim is refused, and asks for the period while there is none", async ({ page }) => {
    await openForm(page);
    const empty = page.locator("#workedTaxEmpty");
    await expect(empty).toHaveText("Fill in the period and the accounts and the tax appears here.");
    await fillALossPeriod(page);
    await expect(empty).toBeHidden();
    await page.locator("#periodStart").fill("2020-04-01");
    await page.locator("#periodEnd").fill("2021-03-31");
    await openFoldsAround(page, "claimLossCarriedBack");
    await page.locator("#claimLossCarriedBack").check();
    await answerTradeOfPreviousPeriod(page);
    await page.locator("#priorPeriodProfitsBeforeDonations").fill("80000");
    await expect(empty).toBeVisible();
    await expect(empty).toHaveText(
      "Submit does not hold the Corporation Tax rates of the financial year 2019, 1 April 2019 to 31 March 2020, so it cannot work out the repayment for the previous period. Untick the claim to carry the loss back, file this return, and make that claim in a letter to HMRC",
    );
    await page.locator("#workedTax").screenshot({ path: recordScreenshotPath("ct600-claim-refused", 1280) });
    await page.locator("#claimLossCarriedBack").uncheck();
    await expect(empty).toBeHidden();
    await page.locator("#periodEnd").fill("");
    await expect(empty).toHaveText("Fill in the period and the accounts and the tax appears here.");
  });

  test("an error of a period that files one return names no return", async ({ page }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "annualInvestmentAllowance");
    await page.locator("#annualInvestmentAllowance").fill("1500000");
    await page.locator("#annualInvestmentAllowance").blur();
    const error = page.locator("#annualInvestmentAllowance-error");
    await expect(error).toContainText("1,000,000 at most");
    await expect(error).not.toContainText("of 2");
  });

  test("a claim to carry a loss back asks about the trade in the previous period, and a No refuses it at the question", async ({
    page,
  }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "claimLossCarriedBack");
    const carriedOn = page.locator("#priorPeriodTradeCarriedOn");
    const inUk = page.locator("#priorPeriodTradeInUk");
    await expect(carriedOn).toBeHidden();
    await expect(inUk).toBeHidden();
    await page.locator("#claimLossCarriedBack").check();
    await page.locator("#priorPeriodProfitsBeforeDonations").fill("80000");
    await expect(carriedOn).toBeVisible();
    await expect(inUk).toBeVisible();
    await page.locator("#priorPeriodTradeCarriedOnNo").check();
    await expect(page.locator("#priorPeriodTradeCarriedOn-error")).toContainText("section 37(6)(a)");
    await page.locator("#priorPeriodTradeCarriedOnYes").check();
    await expect(page.locator("#priorPeriodTradeCarriedOn-error")).toHaveCount(0);
    await page.locator("#priorPeriodTradeInUkNo").check();
    await expect(page.locator("#priorPeriodTradeInUk-error")).toContainText("section 37(6)(b)");
    await expect(page.locator("#workedCarryBack")).toHaveCount(0);
    await page.locator("#priorPeriodTradeInUkYes").check();
    await expect(page.locator("#priorPeriodTradeInUk-error")).toHaveCount(0);
    await expect(page.locator("#workedCarryBack")).toBeVisible();
    await page.locator("#claimLossCarriedBack").uncheck();
    await expect(carriedOn).toBeHidden();
    await expect(inUk).toBeHidden();
  });

  test("a refused claim reads in Welsh beside its box and in the tax panel when the reader chose Welsh", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("siteLanguage", "cy"));
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "claimLossCarriedBack");
    await page.locator("#claimLossCarriedBack").check();
    await page.locator("#priorPeriodProfitsBeforeDonations").fill("80000");
    const panel = page.locator("#workedTaxEmpty");
    await expect(panel).toHaveText("Dywedwch a oedd y cwmni’n cynnal y fasnach yn y cyfnod blaenorol");
    await page.locator("#priorPeriodTradeCarriedOnNo").check();
    const words = "Dim ond i gyfnod pan oedd y cwmni’n cynnal yr un fasnach y mae colled fasnachu’n mynd yn ôl";
    await expect(page.locator("#priorPeriodTradeCarriedOn-error")).toContainText(words);
    await expect(panel).toContainText(words);
    await answerTradeOfPreviousPeriod(page);
    await page.locator("#priorPeriodDonations").fill("80001");
    await expect(panel).toHaveText(
      "Mae cyfraniadau cymhwysol y cyfnod blaenorol, £80,001, yn fwy na’i elw cyn cyfraniadau cymhwysol, £80,000",
    );
  });

  test("a carry-back with no previous profits asks for them", async ({ page }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "claimLossCarriedBack");
    await page.locator("#claimLossCarriedBack").check();
    await answerTradeOfPreviousPeriod(page);
    await page.locator("#priorPeriodProfitsBeforeDonations").focus();
    await page.locator("#priorPeriodProfitsBeforeDonations").blur();
    await expect(page.locator("#priorPeriodProfitsBeforeDonations-errors, #priorPeriodProfitsBeforeDonations-error").first()).toContainText(
      "Enter the previous period's profits before donations, from box 300 of its return.",
    );
    await page.locator("#priorPeriodProfitsBeforeDonations").fill("80000");
    await page.locator("#priorPeriodProfitsBeforeDonations").blur();
    await expect(page.locator("#lossCarriedBack")).toHaveValue("50100");
    await expect(page.locator("#formSections")).not.toContainText("Enter the previous period's profits before donations, from box 300");
  });

  test("the period says that its dates are wrong once the second is left, and not while either is typed", async ({ page }) => {
    await openForm(page);
    const error = page.locator("#period-error");
    const type = async (id, digits) => {
      await page.locator(`#${id}`).focus();
      await page.keyboard.type(digits);
    };
    await type("periodStart", "010420");
    await expect(page.locator("#periodStart")).toHaveValue("0020-04-01");
    await expect(error).toHaveCount(0);
    await page.keyboard.type("25");
    await expect(page.locator("#periodStart")).toHaveValue("2025-04-01");
    await type("periodEnd", "3103");
    await expect(error).toHaveCount(0);
    await page.keyboard.type("2");
    await expect(page.locator("#periodEnd")).toHaveValue("0002-03-31");
    await expect(error).toHaveCount(0);
    await page.locator("#utr").focus();
    await expect(error).toContainText("The period");

    await type("periodEnd", "31032026");
    await expect(error).toHaveCount(0);
    await type("periodStart", "01042027");
    await page.locator("#utr").focus();
    await expect(error).toContainText("The period cannot end before it starts");
  });

  test("the preview says that the period needs its dates when neither has been typed", async ({ page }) => {
    await openForm(page);
    await page.locator("#previewBtn").click();
    await expect(page.locator("#period-error")).toBeVisible();
    await expect(page.locator("#formView")).toBeVisible();
  });

  test("a claim for the loss takes the whole that the other profits allow, follows them, and goes when it is unticked", async ({
    page,
  }) => {
    await openForm(page);
    await fillALossPeriod(page);
    await openFoldsAround(page, "claimLossAgainstTotalProfits");
    const claim = page.locator("#claimLossAgainstTotalProfits");
    await expect(page.locator('label[for="claimLossAgainstTotalProfits"]')).toContainText(
      "Claim this period's trading loss against its other profits",
    );
    const box275 = page.locator("#lossAgainstTotalProfits");
    await expect(claim).not.toBeChecked();
    await expect(box275).toHaveValue("0");
    await expect(box275).toHaveAttribute("readonly", "");
    const borderOf = (field) => field.evaluate((input) => getComputedStyle(input).borderTopStyle);
    expect(await borderOf(box275), "a worked box does not look like one to type in").toBe("dashed");
    expect(await borderOf(page.locator("#lossesBroughtForward"))).toBe("solid");

    await claim.check();
    await expect(box275).toHaveValue("0");
    await openFoldsAround(page, "nonTradingLoanRelationshipCredits");
    for (const interest of ["2000", "1500"]) {
      await page.locator("#nonTradingLoanRelationshipCredits").fill(interest);
      await expect(box275).toHaveValue(interest);
    }
    await page.locator("#foldTradingLosses").screenshot({ path: recordScreenshotPath("ct600-loss-claim", 1280) });
    await claim.uncheck();
    await expect(box275).toHaveValue("0");
  });

  test("the donations field adds the donations back and claims them in box 305", async ({ page }) => {
    await openForm(page);
    await page.locator("#regimeSmall").check();
    const entries = {
      periodStart: "2025-04-01",
      periodEnd: "2026-03-31",
      currentTurnover: "100000",
      currentCostOfSales: "10000",
      currentAdministrativeExpenses: "30000",
      currentInterestReceivable: "0",
      currentTax: "0",
      donations: "1000",
    };
    for (const [id, value] of Object.entries(entries)) {
      await page.locator(`#${id}`).fill(value);
      await page.locator(`#${id}`).blur();
    }
    await expect(page.locator("#workedTax")).toContainText("Box 305: Qualifying donations");
    await expect(page.locator("#workedTax")).toContainText("Box 155: Trading profits");
  });

  async function fillAProfitPeriod(page) {
    await page.locator("#regimeSmall").check();
    const entries = {
      periodStart: "2025-04-01",
      periodEnd: "2026-03-31",
      currentTurnover: "100000",
      currentCostOfSales: "10000",
      currentAdministrativeExpenses: "30000",
      currentInterestReceivable: "0",
      currentTax: "0",
    };
    for (const [id, value] of Object.entries(entries)) {
      await page.locator(`#${id}`).fill(value);
      await page.locator(`#${id}`).blur();
    }
  }

  for (const width of [1280, 390]) {
    test(`full expensing is taken in its own boxes and comes off the trading profit, not the main pool figure at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openForm(page);
      await fillAProfitPeriod(page);
      await expect(page.locator("#workedTax")).toContainText("£60,000");
      await openFoldsAround(page, "fullExpensingAllowances");
      await page.locator("#fullExpensingAllowances").fill("20000");
      await openFoldsAround(page, "fullExpensingBalancingCharges");
      await page.locator("#fullExpensingBalancingCharges").fill("500");
      await openFoldsAround(page, "fullExpensingBalancingCharges");
      await page.locator("#fullExpensingBalancingCharges").blur();
      await expect(page.locator("#workedTax")).toContainText("Box 155: Trading profits");
      await expect(page.locator("#workedTax")).toContainText("£40,500");
      await expect(page.locator("#mainPoolAllowances")).toHaveValue("0");
      expect(await pageScrollsSideways(page)).toBe(false);
      const cookieDecline = page.getByRole("button", { name: "Decline" });
      if (await cookieDecline.isVisible()) await cookieDecline.click();
      await page.locator("#section-allowances").screenshot({ path: recordScreenshotPath("ct600-capital-allowance-classes", width) });
    });
  }

  test("the other capital allowance classes and the qualifying expenditure boxes are inputs, and the special rate allowance asks for box 773", async ({
    page,
  }) => {
    await openForm(page);
    await fillAProfitPeriod(page);
    await page.locator("#utr").fill("8596148860");
    await page.locator("#declarantName").fill("Carol Smith");
    for (const id of [
      "specialRateAllowances",
      "specialRateBalancingCharges",
      "specialRatePoolAllowances",
      "specialRatePoolAnnualInvestmentAllowance",
      "specialRatePoolBalancingCharges",
      "annualInvestmentAllowanceOutsideTrade",
      "firstYearAllowanceExpenditure",
      "otherMachineryAndPlantExpenditure",
    ]) {
      await openFoldsAround(page, id);
      await expect(page.locator(`#${id}`), id).toBeVisible();
    }
    await openFoldsAround(page, "specialRateAllowances");
    await page.locator("#specialRateAllowances").fill("3000");
    await openFoldsAround(page, "specialRateAllowanceExpenditure");
    await page.locator("#specialRateAllowanceExpenditure").focus();
    await openFoldsAround(page, "specialRateAllowanceExpenditure");
    await page.locator("#specialRateAllowanceExpenditure").blur();
    await expect(page.locator("#specialRateAllowanceExpenditure-error")).toContainText("box 773");
    await openFoldsAround(page, "specialRateAllowanceExpenditure");
    await page.locator("#specialRateAllowanceExpenditure").fill("6000");
    await openFoldsAround(page, "specialRateAllowanceExpenditure");
    await page.locator("#specialRateAllowanceExpenditure").blur();
    await expect(page.locator("#specialRateAllowanceExpenditure-error")).toHaveCount(0);
    await expect(page.locator("#workedTax")).toContainText("£57,000");
  });

  test("a micro-entity's book opens the micro accounts, and the preview sends the micro request", async ({ page }) => {
    const previewRequests = [];
    await openForm(page, previewRequests);
    await page.locator("#booksImportFile").setInputFiles({
      name: "precision-code.diya-gl.zip",
      mimeType: "application/zip",
      buffer: await zippedPrecisionCodeBook(),
    });
    await expect(page.locator("#booksImportStatus")).toContainText("Filled", { timeout: 60_000 });
    await expect(page.locator("#regimeMicro")).toBeChecked();
    await expect(page.locator("#microCurrentTurnover")).toBeVisible();
    await expect(page.locator("#microCurrentTurnover")).toHaveValue("341700");
    await expect(page.locator("#microPriorFixedAssets")).toBeVisible();
    await expect(page.locator("#currentTurnover")).toBeHidden();
    await expect(page.locator("#principalActivity")).toBeHidden();
    await expect(page.locator("#statementSmallCompaniesRegime")).toBeHidden();
    await completeTheAnswersTheBookLeaves(page, { regime: "micro" });
    await expect(page.locator("[aria-invalid=true]")).toHaveCount(0);

    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    expect(previewRequests).toHaveLength(1);
    const sent = previewRequests[0];
    expect(sent.smallCompany).toBeUndefined();
    expect(sent.statementsAccepted).toEqual({
      section477Exemption: true,
      membersNotRequiredAudit: true,
      directorsResponsibilities: true,
      microEntityProvisions: true,
    });
    expect(sent.balanceSheet.priorYear.fixedAssets).toBe(182902);
    expect(sent.profitAndLoss.currentYear).toMatchObject({ turnover: 341700, otherIncome: 275, tax: 31282 });
    await expect(page.locator("#review-row-accountsRegime")).toContainText("Micro-entity accounts (FRS 105)");
    await expect(page.locator("#review-row-microCurrentRawMaterials")).toContainText("Cost of raw materials and consumables, this year");
    await expect(page.locator("#review-row-statementMicroEntityProvisions")).toContainText("Yes");
  });

  for (const [language, pageUrl, warning] of [
    ["English", PAGE_URL, "These accounts state last year's turnover, costs and profit as 0."],
    [
      "Welsh",
      PAGE_URL.replace("/companies-house/", "/cy/companies-house/"),
      "Mae’r cyfrifon hyn yn nodi trosiant, costau ac elw’r llynedd fel 0.",
    ],
  ]) {
    for (const [regime, turnover] of [
      ["micro", "#microPriorTurnover"],
      ["small", "#priorTurnover"],
    ]) {
      test(`the review of ${regime} accounts says in ${language} that last year's trading is 0, until it is typed`, async ({ page }) => {
        await openForm(page, [], undefined, { pageUrl });
        await dropBook(page, { regime, asSpreadsheets: true });
        if (regime === "small") await page.locator("#accountingPolicies").fill("Historical cost basis.");
        await completeTheAnswersTheBookLeaves(page, { regime });
        await page.locator("#previewBtn").click();
        await expect(page.locator("#emptyPriorTrading")).toBeVisible();
        await expect(page.locator("#emptyPriorTrading")).toContainText(warning);

        await page.locator("#backToFormBtn").click();
        await page.locator(turnover).fill("98000");
        await page.locator("#previewBtn").click();
        await expect(page.locator("#previewView")).toBeVisible();
        await expect(page.locator("#emptyPriorTrading")).toBeHidden();
      });
    }
  }

  test("micro-entity accounts ask for the note on advances to directors and the preview sends it", async ({ page }) => {
    const previewRequests = [];
    await openForm(page, previewRequests);
    await dropBook(page, { regime: "micro" });
    for (const id of [
      "directorsAdvanceName",
      "directorsAdvanceTerms",
      "directorsAdvanceAtStart",
      "directorsAdvanceMade",
      "directorsAdvanceRepaid",
    ]) {
      await openFoldsAround(page, id);
      await expect(page.locator(`#${id}`), id).toBeVisible();
    }
    await expect(page.locator("#principalActivity")).toBeHidden();
    await expect(page.locator("#accountingPolicies")).toBeHidden();
    await completeTheAnswersTheBookLeaves(page, { regime: "micro" });
    const director = await page.locator("#directorName").inputValue();
    await page.locator("#directorsAdvanceName").fill(director);
    await page.locator("#directorsAdvanceTerms").fill("Interest free and repayable on demand");
    await page.locator("#directorsAdvanceAtStart").fill("0");
    await page.locator("#directorsAdvanceMade").fill("443");
    await page.locator("#directorsAdvanceRepaid").fill("0");
    await expect(page.locator("[aria-invalid=true]")).toHaveCount(0);

    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    expect(previewRequests).toHaveLength(1);
    expect(previewRequests[0].directorsAdvances).toEqual([
      { name: director, terms: "Interest free and repayable on demand", balanceAtStart: 0, advanced: 443, repaid: 0, balanceAtEnd: 443 },
    ]);
    await expect(page.locator("#review-row-directorsAdvanceTerms")).toContainText("Interest free and repayable on demand");
  });

  function ixbrlAccountsFile(caseName, overrides = {}) {
    const cases = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), "scripts/fixtures/companies-house-test-service-cases.json"), "utf-8"),
    );
    const { name, type, govTestScenario, expectedOutcome, ...requestBody } = cases.find((testCase) => testCase.name === caseName);
    const errors = [];
    const accounts = extractAndValidateAccountsParameters(
      { body: JSON.stringify({ ...requestBody, companyNumber: "00000007", companyName: "Precision Code Ltd", ...overrides }) },
      errors,
    );
    expect(errors).toEqual([]);
    return { name: `${caseName}.xhtml`, mimeType: "application/xhtml+xml", buffer: Buffer.from(buildAccountsIxbrl(accounts)) };
  }

  test("a dropped small company iXBRL document fills the accounts section and the depreciation added back", async ({ page }) => {
    await openForm(page);
    await page.locator("#booksImportFile").setInputFiles(ixbrlAccountsFile("small-company-accounts-full"));
    await expect(page.locator("#booksImportStatus")).toContainText("Filled", { timeout: 60_000 });
    await expect(page.locator("#regimeSmall")).toBeChecked();
    await expect(page.locator("#periodStart")).toHaveValue("2025-04-01");
    await expect(page.locator("#periodEnd")).toHaveValue("2026-03-31");
    await expect(page.locator("#currentTurnover")).toHaveValue("8500");
    await expect(page.locator("#currentCashAtBank")).toHaveValue("5200");
    await expect(page.locator("#priorTurnover")).toHaveValue("7639");
    await expect(page.locator("#includeFixedAssetNote")).toBeChecked();
    await expect(page.locator("#depreciation")).toHaveValue("400");
    await expect(page.locator("#principalActivity")).toHaveValue("the retail of accounting software");
    await expect(page.locator("#directorName")).toHaveValue("Antony Christopher Cartwright");
  });

  test("a Company Tax Return filed for the company fills the accounts from its document and the return's answers from its boxes", async ({
    page,
  }) => {
    const ctName = "2026-10-24T11:30:00.000Z-ABCDEF0123456789.json";
    const submission = {
      requests: [],
      status: 200,
      body: {},
      receiptList: [
        {
          name: ctName,
          kind: "company-tax-return",
          companyNumber: "00000007",
          periodStart: "2025-04-01",
          periodEnd: "2026-03-31",
          timestamp: "2026-10-24T11:30:00.000Z",
        },
        {
          name: "2026-10-25T10:00:00.000Z-00001B.json",
          kind: "companies-house-accounts",
          companyNumber: "00000003",
          periodStart: "2025-04-01",
          periodEnd: "2026-03-31",
          timestamp: "2026-10-25T10:00:00.000Z",
        },
        { name: "2026-10-26T10:00:00.000Z-VAT1.json", kind: null, timestamp: "2026-10-26T10:00:00.000Z" },
      ],
      receiptsByName: {
        [ctName]: {
          kind: "company-tax-return",
          statusCode: "ACCEPT",
          correlationId: "ABCDEF0123456789",
          filed: {
            boxes: {
              2: "00000007",
              3: "8596148860",
              30: "2025-04-01",
              35: "2026-03-31",
              160: 1200,
              170: 350,
              975: "Antony Cartwright",
              440: 9198,
            },
            accountsIxbrl: ixbrlAccountsFile("small-company-accounts-full").buffer.toString("utf-8"),
          },
        },
      },
    };
    await openForm(page, [], submission);
    await expect(page.locator("#filedReceipts label")).toHaveText([
      "Company Tax Return, 1 April 2025 to 31 March 2026, filed 24 October 2026",
    ]);

    await page.locator("#filedReceiptsUse").click();

    const status = page.locator("#booksImportStatus");
    await expect(status).toContainText("your Company Tax Return for 1 April 2025 to 31 March 2026", { timeout: 60_000 });
    await expect(status).toContainText("The return's own answers as filed fill");
    await expect(page.locator("#periodStart")).toHaveValue("2025-04-01");
    await expect(page.locator("#periodEnd")).toHaveValue("2026-03-31");
    await expect(page.locator("#currentTurnover")).toHaveValue("8500");
    await expect(page.locator("#currentCashAtBank")).toHaveValue("5200");
    await expect(page.locator("#utr")).toHaveValue("8596148860");
    await expect(page.locator("#lossesBroughtForward")).toHaveValue("1200");
    await expect(page.locator("#nonTradingLoanRelationshipCredits")).toHaveValue("350");
    await expect(page.locator("#declarantName")).toHaveValue("Antony Cartwright");
  });

  test("a company whose last return Submit filed starts this year's from it, with last year's accounts as the prior year", async ({
    page,
  }) => {
    // A loss pool larger than the profit leaves losses to carry forward and no tax to set income tax against.
    const values = { ...(await filledFormValues(page)), lossesBroughtForward: "1000000000", incomeTaxDeducted: "", taxAlreadyPaid: "0" };
    const ctName = "2026-10-24T11:30:00.000Z-ABCDEF0123456789.json";
    const submission = {
      requests: [],
      status: 200,
      body: {},
      receiptList: [
        {
          name: ctName,
          kind: "company-tax-return",
          companyNumber: "00000007",
          periodStart: "2025-04-01",
          periodEnd: "2026-03-31",
          timestamp: "2026-10-24T11:30:00.000Z",
        },
      ],
      receiptsByName: {
        [ctName]: {
          kind: "company-tax-return",
          statusCode: "ACCEPT",
          formRequest: { company: { companyNumber: "00000007", companyName: "Precision Code Ltd" }, values },
          filed: {
            boxes: {
              2: "00000007",
              30: "2025-04-01",
              35: "2026-03-31",
              300: 41750,
              305: 500,
              315: 41250,
              326: 1,
              620: 12000,
              975: values.declarantName,
              985: "Director",
            },
            accountsIxbrl: ixbrlAccountsFile("small-company-accounts-full").buffer.toString("utf-8"),
          },
        },
      },
    };
    await openForm(page, [], submission);
    const panel = page.locator("#lastYearPanel");
    await expect(panel).toContainText("Submit filed this company's Company Tax Return for 1 April 2025 to 31 March 2026.");
    await page.waitForLoadState("networkidle");
    expect(submission.receiptListSearches).toEqual([
      "?receiptKind=company-tax-return,micro-entity-accounts,small-company-accounts,accounts",
    ]);

    await page.getByRole("button", { name: "Start from last year's return" }).click();

    await expect(page.locator("#lastYearStarted")).toContainText("Started from your Company Tax Return for 1 April 2025 to 31 March 2026", {
      timeout: 60_000,
    });
    await expect(page.locator("#lastYearStarted")).toContainText("Box 160 is the losses it carried forward.");
    await expect(page.locator("#lastYearStarted")).toContainText("Last year's accounts figures are those filed with that return.");
    await expect(page.locator("#periodStart")).toHaveValue("2026-04-01");
    await expect(page.locator("#periodEnd")).toHaveValue("2027-03-31");
    await expect(page.locator("#priorPeriodProfitsBeforeDonations")).toHaveValue("41750");
    await expect(page.locator("#priorPeriodDonations")).toHaveValue("500");
    await expect(page.locator("#priorPeriodStart")).toHaveValue("2025-04-01");
    await expect(page.locator("#priorPeriodAssociatedCompanies")).toHaveValue("1");
    await expect(page.locator("#priorPeriodFrankedInvestmentIncome")).toHaveValue("12000");
    await expect(page.locator("#associatedCompanies")).toHaveValue("1");
    await expect(page.locator("#tradeName")).toHaveValue(values.tradeName);
    await expect(page.locator("#declarantName")).toHaveValue(values.declarantName);
    await expect(page.locator("#statementSection477Exemption")).toBeChecked();
    await expect(page.locator("#regimeSmall")).toBeChecked();
    await expect(page.locator("#priorTurnover")).toHaveValue("8500");
    await expect(page.locator("#priorCashAtBank")).toHaveValue("5200");
    await expect(page.locator("#currentTurnover")).toHaveValue("0");
    const carried = Number(await page.locator("#lossesBroughtForward").inputValue());
    expect(carried).toBeGreaterThan(0);
    expect(carried).toBeLessThan(1000000000);
  });

  test("a return that kept no accounts takes last year's accounts from the register, and one that kept no answers leaves box 160", async ({
    page,
  }) => {
    const ctName = "2026-10-24T11:30:00.000Z-ABCDEF0123456789.json";
    const submission = {
      requests: [],
      status: 200,
      body: {},
      receiptList: [
        {
          name: ctName,
          kind: "company-tax-return",
          companyNumber: "00000007",
          periodStart: "2025-04-01",
          periodEnd: "2026-03-31",
          timestamp: "2026-10-24T11:30:00.000Z",
        },
      ],
      receiptsByName: {
        [ctName]: {
          kind: "company-tax-return",
          statusCode: "ACCEPT",
          filed: { boxes: { 2: "00000007", 30: "2025-04-01", 35: "2026-03-31", 326: 0 } },
        },
      },
    };
    await openForm(page, [], submission);
    await page.route("**/api/v1/companies-house/company/00000007/last-accounts", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          outcome: "mapped",
          set: { madeUpDate: "2026-03-31" },
          accounts: {
            regime: "micro",
            balanceSheet: { fixedAssets: 800, currentAssets: 6000, calledUpShareCapital: 100 },
            profitAndLoss: null,
          },
        }),
      }),
    );

    await page.getByRole("button", { name: "Start from last year's return" }).click();

    const started = page.locator("#lastYearStarted");
    await expect(started).toContainText("That return kept no answers to work its losses from, so box 160 is left for you.", {
      timeout: 60_000,
    });
    await expect(started).toContainText("Last year's accounts figures are the company's accounts on the Companies House register.");
    await expect(page.locator("#regimeMicro")).toBeChecked();
    await expect(page.locator("#microPriorFixedAssets")).toHaveValue("800");
    await expect(page.locator("#microPriorCurrentAssets")).toHaveValue("6000");
    await expect(page.locator("#periodEnd")).toHaveValue("2027-03-31");
  });

  test("a company with no return filed through Submit is offered no start from last year", async ({ page }) => {
    await openForm(page, [], { requests: [], status: 200, body: {}, receiptList: [] });
    await expect(page.locator("#lastYearPanel")).toBeHidden();
  });

  test("a dropped micro-entity iXBRL document opens the micro accounts with its balance sheets", async ({ page }) => {
    await openForm(page);
    await page.locator("#booksImportFile").setInputFiles(ixbrlAccountsFile("micro-entity-accounts"));
    await expect(page.locator("#booksImportStatus")).toContainText("Filled", { timeout: 60_000 });
    await expect(page.locator("#regimeMicro")).toBeChecked();
    await expect(page.locator("#microCurrentFixedAssets")).toHaveValue("800");
    await expect(page.locator("#microPriorFixedAssets")).toHaveValue("0");
  });

  test("an iXBRL document for another company fills nothing", async ({ page }) => {
    await openForm(page);
    await page
      .locator("#booksImportFile")
      .setInputFiles(ixbrlAccountsFile("small-company-accounts-full", { companyNumber: OTHER_COMPANY_NUMBER }));
    await expect(page.locator("#booksImportStatus")).toContainText(OTHER_COMPANY_NUMBER, { timeout: 60_000 });
    await expect(page.locator("#booksImportStatus")).toContainText("Nothing filled");
    await expect(page.locator("#currentTurnover")).toHaveValue("0");
    await expect(page.locator("#periodStart")).toHaveValue("");
  });

  test("an iXBRL document for another period than the form holds fills nothing", async ({ page }) => {
    await openForm(page);
    await page.locator("#periodStart").fill("2024-01-01");
    await page.locator("#periodEnd").fill("2024-12-31");
    await page.locator("#booksImportFile").setInputFiles(ixbrlAccountsFile("small-company-accounts-full"));
    await expect(page.locator("#booksImportStatus")).toContainText("end on 2026-03-31", { timeout: 60_000 });
    await expect(page.locator("#booksImportStatus")).toContainText("Nothing filled");
    await expect(page.locator("#currentTurnover")).toHaveValue("0");
    await expect(page.locator("#periodEnd")).toHaveValue("2024-12-31");
  });

  test("the send-to question offers HMRC alone where the joint filing is not enabled", async ({ page }) => {
    await serveRealSite(page);
    const catalogue = fs
      .readFileSync(path.join(PUBLIC_ROOT, "submit.catalogue.toml"), "utf-8")
      .replace(/(id = "file-company-tax-return-with-accounts"[\s\S]*?environments = )\[[^\]]*\]/, '$1["prod"]');
    await page.route("**/submit.catalogue.toml", (route) => route.fulfill({ status: 200, contentType: "text/x-toml", body: catalogue }));
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });
    await page.locator("#companyNumber").fill("00000007");
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#formView")).toBeVisible();
    await expect(page.locator("#sendToHmrc")).toBeChecked();
    await expect(page.locator("#sendToBoth")).toBeHidden();
    await expect(page.locator("#sendToBoth")).toBeDisabled();
    await expect(page.locator("#sendTo-hint")).toHaveText("The accounts go to HMRC with the Company Tax Return.");
  });

  test("the send-to question offers both choices where the joint filing is enabled", async ({ page }) => {
    await openForm(page);
    await expect(page.locator("#sendToBoth")).toBeVisible();
    await expect(page.locator("#sendToBoth")).toBeEnabled();
    await expect(page.locator("#sendTo-hint")).toContainText("Companies House gets the accounts first");
  });

  test("the send-to question offers the full or filleted copy for a small company and the note for a micro-entity", async ({ page }) => {
    await openForm(page);
    await page.locator("#regimeSmall").check();
    await expect(page.locator("#sendToHmrc")).toBeChecked();
    await expect(page.locator("#companiesHouseCopyGroup")).toBeHidden();
    await expect(page.locator("#companiesHouseMicroNote")).toBeHidden();

    await page.locator("#sendToBoth").check();
    await expect(page.locator("#companiesHouseCopyGroup")).toBeVisible();
    await expect(page.locator("#copyFull")).toBeChecked();
    await page.locator("#copyFilleted").check();
    await expect(page.locator("#copyFilleted")).toBeChecked();
    await expect(page.locator("#copyFull")).not.toBeChecked();
    await expect(page.locator("#companiesHouseMicroNote")).toBeHidden();

    await page.locator("#regimeMicro").check();
    await expect(page.locator("#companiesHouseCopyGroup")).toBeHidden();
    await expect(page.locator("#companiesHouseMicroNote")).toBeVisible();
    await expect(page.locator("#companiesHouseMicroNote")).toContainText("The profit and loss account goes to HMRC only.");

    await page.locator("#sendToHmrc").check();
    await expect(page.locator("#companiesHouseMicroNote")).toBeHidden();
    await page.locator("#regimeSmall").check();
    await expect(page.locator("#companiesHouseCopyGroup")).toBeHidden();
  });

  test("switching the regime keeps each regime's figures", async ({ page }) => {
    await openForm(page);
    await page.locator("#regimeMicro").check();
    await page.locator("#microCurrentTurnover").fill("1000");
    await page.locator("#regimeSmall").check();
    await expect(page.locator("#currentTurnover")).toBeVisible();
    await expect(page.locator("#microCurrentTurnover")).toBeHidden();
    await page.locator("#regimeMicro").check();
    await expect(page.locator("#microCurrentTurnover")).toHaveValue("1000");
  });

  const CLIENT = {
    clientId: "client-1",
    displayName: "Precision Code Ltd",
    identifiers: { utr: "1234567890", companyNumber: "00000007" },
    archivedAt: null,
  };

  async function openPracticePage(page, { clients = [CLIENT], previewRequests = [], ...rest } = {}) {
    await serveRealSite(page, previewRequests, undefined, { clientsStatus: 200, clientsBody: { clients }, ...rest });
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });
  }

  test("asks who the return is for only when the practice clients call answers 200", async ({ page }) => {
    await serveRealSite(page, [], undefined, { clientsStatus: 403, clientsBody: { message: "licence needed" } });
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#companyNumber")).toBeVisible();
    await expect(page.getByText("Who is this return for?")).toBeHidden();
  });

  test("lists my own company and each client that is not archived", async ({ page }) => {
    await openPracticePage(page, {
      clients: [CLIENT, { ...CLIENT, clientId: "client-2", displayName: "Archived Ltd", archivedAt: "2026-01-01" }],
    });
    await expect(page.getByText("Who is this return for?")).toBeVisible();
    await expect(page.locator("#clientChoiceOptions label")).toHaveText(["My own company", "Precision Code Ltd (00000007)"]);
  });

  test("a client fills the company number and the UTR and files as the agent", async ({ page }) => {
    const previewRequests = [];
    await openPracticePage(page, { previewRequests });
    await page.locator("#clientChoice-client-1").check();
    await expect(page.locator("#companyNumber")).toHaveValue("00000007");
    await expect(page.locator("#companyNumber")).toHaveJSProperty("readOnly", true);
    await expect(page.locator("#practiceNameGroup")).toBeVisible();
    await page.locator("#practiceName").fill(PRACTICE_NAME);
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#formView")).toBeVisible();
    await expect(page.locator("#utr")).toHaveValue("1234567890");
    await expect(page.locator("#utr")).toHaveJSProperty("readOnly", true);
    await expect(page.locator("#declarantStatus")).toHaveValue("Agent");
    await expect(page.locator("#agentSection")).toBeVisible();
    await expect(page.locator("#sendToBoth")).toBeDisabled();
    await expect(page.locator("#gatewayWhose")).toContainText("practice's own agent");

    await dropBook(page);
    await page.locator("#directorDateApproved").fill("2026-09-15");
    await page.locator("#averageEmployeesPriorYear").fill("1");
    for (const id of [
      "statementSection477Exemption",
      "statementMembersNotRequiredAudit",
      "statementDirectorsResponsibilities",
      "statementSmallCompaniesRegime",
      "goingConcernBasisYes",
      "declarationAccepted",
    ]) {
      await page.locator(`#${id}`).check();
    }
    await page.locator("#previewBtn").click();
    await expect(page.locator("#statusMessagesContainer")).toContainText(
      "that the practice keeps a copy of this return, and that the company's proper officer has confirmed in writing that the return is correct and complete",
    );
    expect(previewRequests).toHaveLength(0);
    await expect(page.locator('label[for="agentAuthorised"]')).toContainText(
      "The practice keeps a copy of this return, and the company's proper officer has confirmed in writing that the return is correct and complete.",
    );

    await page.locator("#agentAuthorised").check();
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    expect(previewRequests).toHaveLength(1);
    expect(previewRequests[0]).toMatchObject({
      clientId: "client-1",
      agent: { practiceName: PRACTICE_NAME, authorisationConfirmed: true },
      declarant: { status: "Agent" },
    });
  });

  test("stops a client with no UTR and links to Practice clients", async ({ page }) => {
    await openPracticePage(page, { clients: [{ ...CLIENT, identifiers: { utr: null, companyNumber: "00000007" } }] });
    await page.locator("#clientChoice-client-1").check();
    await expect(page.locator("#clientStop")).toContainText("Add the company's UTR to Precision Code Ltd on Practice clients");
    await expect(page.locator("#clientStop a")).toHaveAttribute("href", "../practice.html");
    await expect(page.locator("#companyLookupBtn")).toBeDisabled();
  });

  test("a saved book of the client fills the form", async ({ page }) => {
    const requested = [];
    const zipBase64 = (await zippedPrecisionCodeBook()).toString("base64");
    await openPracticePage(page, {
      books: [{ bookId: "book-1", title: "Precision Code FY26", latestVersion: 2 }],
      zipBase64,
      requested,
    });
    await page.locator("#clientChoice-client-1").check();
    await page.locator("#practiceName").fill(PRACTICE_NAME);
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#formView")).toBeVisible();
    await expect(page.locator("#savedBooksSelect option")).toHaveText(["Precision Code FY26 (version 2)"]);
    await page.locator("#savedBooksUse").click();
    await expect(page.locator("#booksImportStatus")).toContainText("Filled", { timeout: 60_000 });
    expect(requested.some((entry) => entry.includes("clientId=client-1"))).toBe(true);
  });

  test("a saved sample DIYA-GL book of the client is refused outside synthetic mode and fills in it", async ({ browser }) => {
    const rateData = await loadTaxDataForBook(sampleBook("marlow-joinery", "2027-03-31").book);
    const { book, lines } = sampleBook("marlow-joinery", "2027-03-31", rateData);
    const zip = new JSZip();
    zip.file("book.toml", canonicalBookToml(stampV5(book)));
    zip.file("lines.jsonl", canonicalLinesJsonl(lines, stampV5(book)));
    const zipBase64 = (await zip.generateAsync({ type: "nodebuffer" })).toString("base64");
    for (const synthetic of [false, true]) {
      const page = await browser.newPage();
      await openPracticePage(page, {
        books: [{ bookId: "book-1", title: "Marlow Joinery sample", latestVersion: 1 }],
        zipBase64,
        synthetic,
      });
      await page.locator("#clientChoice-client-1").check();
      await page.locator("#practiceName").fill(PRACTICE_NAME);
      await page.locator("#companyLookupBtn").click();
      await expect(page.locator("#formView")).toBeVisible();
      await page.locator("#savedBooksUse").click();
      if (synthetic) {
        await page.locator("#bookCompanyYes").click({ timeout: 60_000 });
        await expect(page.locator("#booksImportStatus")).toContainText("from book-1.zip for the period 1 April 2026 to 31 March 2027.", {
          timeout: 60_000,
        });
      } else {
        await expect(page.locator("#booksImportStatus")).toHaveText(
          "The figures from book-1.zip come from a sample DIYA-GL book, so they are not filled: a sample book files only in a test " +
            "account's synthetic mode. Nothing filled.",
        );
        await expect(page.locator("#periodEnd")).toHaveValue("");
      }
      await page.close();
    }
  });
});
