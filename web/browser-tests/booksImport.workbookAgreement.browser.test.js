// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/booksImport.workbookAgreement.browser.test.js
// What the forms say of a Company package: nothing when its accounts are the figures of its entries, the figures and the
// rows when they are not, and a question when its year end is not the one of its entries.

import { test, expect } from "@playwright/test";
import { writeDiyaGlZip } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { loadDiyaGlData } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-loader.js";
import { TYPED_WAGES_NAMES } from "@diy-accounting-uk/diya-gl/dist/app/lib/xlsx-exporter.js";
import { asAnyPackage, writtenPackage, withTurnoverTypedOver, withUndatedSales } from "@app/test-helpers/workbookPackages.js";
import { workbookOf } from "@app/test-helpers/flatRatePackage.js";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { CT600_URL, MICRO_URL, PRECISION, SMALL_URL, chooseFile, openAccountsPage, openPage } from "./booksImportPage.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const NET_ASSETS = "This form was filled with net assets of £304,083, from the figures that we work out.";
const EVERY_LINE =
  "This form was filled with turnover of £339,200, other operating income of £2,500 and Corporation Tax of £31,282, from the figures " +
  "that we work out.";
const FORMS = [
  ["micro-entity accounts", MICRO_URL, NET_ASSETS],
  ["small company accounts", SMALL_URL, EVERY_LINE],
  [
    "Company Tax Return",
    CT600_URL,
    "This form was filled with turnover of £341,700 and Corporation Tax of £31,282, from the figures that we work out.",
  ],
];
const welsh = (url) => url.replace("/companies-house/", "/cy/companies-house/");
const note = (page) => page.locator("#workbookAgreement");
const status = (page) => page.locator("#booksImportStatus");
const atSend = (page) => page.locator("#workbookAgreementAtSend");
const lineAtSend = (page) => page.locator("#workbookWarningAtSend");
const FILLED = "for the period 1 April 2025 to 31 March 2026.";

let written;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  written = await writtenPackage();
});
test.beforeEach(() => test.setTimeout(180_000));

for (const [form, url, lines] of FORMS) {
  for (const [kind, packageOf] of [
    ["package with the tabs of today", async () => written],
    ["package with the tabs Month 01 to Month 12", () => asAnyPackage(written)],
  ]) {
    test(`a ${kind} fills the ${form} with no warning when its accounts agree`, async ({ page }) => {
      await openAccountsPage(page, url, PRECISION.number);
      await chooseFile(page, "accounts.zip", await packageOf());
      await expect(status(page)).toContainText(FILLED, { timeout: 120_000 });
      await expect(page.locator("#periodEnd")).toHaveValue("2026-03-31");
      await expect(note(page)).toBeHidden();
    });
  }

  test(`a package that differs fills the ${form} with our figures and names each figure that differs`, async ({ page }) => {
    await openAccountsPage(page, url, PRECISION.number);
    await chooseFile(page, "accounts.zip", await withTurnoverTypedOver(written, 342700));
    await expect(status(page)).toContainText(FILLED, { timeout: 120_000 });
    await expect(note(page)).toBeVisible();
    await expect(note(page).locator("li")).toHaveText([
      "Your workbook shows turnover of £342,700.00. We work it out as £341,700.00.",
      "Your workbook shows a profit before tax of £170,563.02. We work it out as £169,563.02.",
      "Your workbook shows Corporation Tax of £31,547.12. We work it out as £31,282.12.",
      "Your workbook shows net assets of £303,817.90. We work it out as £304,082.90.",
    ]);
    await expect(note(page)).toContainText(lines);
    await expect(atSend(page).locator("li")).toHaveCount(4);
    await chooseFile(page, "accounts.zip", written);
    await expect(note(page)).toBeHidden();
    await expect(status(page)).toContainText(FILLED, { timeout: 120_000 });
    await expect(note(page)).toBeHidden();
  });

  test(`the Welsh ${form} names the figures that differ in Welsh`, async ({ page }) => {
    await openAccountsPage(page, welsh(url), PRECISION.number);
    await chooseFile(page, "accounts.zip", await withTurnoverTypedOver(written, 342700));
    await expect(note(page).locator("li").first()).toHaveText(
      "Mae eich gweithlyfr yn dangos trosiant o £342,700.00. Ein ffigur ni yw £341,700.00.",
      { timeout: 120_000 },
    );
    await expect(note(page)).not.toContainText(/workbook|We work/);
  });
}

test("a package with rows that no line takes names them, and ends a long list with a count", async ({ page }) => {
  await openAccountsPage(page, MICRO_URL, PRECISION.number);
  await chooseFile(page, "accounts.zip", await asAnyPackage(await withUndatedSales(written, { count: 12 })));
  await expect(note(page)).toContainText("12 rows of your workbook are not in this form,", { timeout: 120_000 });
  const rows = note(page).locator("ul").first().locator("li");
  await expect(rows).toHaveCount(11);
  await expect(rows.first()).toHaveText("Sales.xlsx, sheet Month 01, row 5, £1,200.00 with VAT: it has no date");
  await expect(rows.last()).toHaveText("and 2 more");
});

for (const [language, urlOf, legend, answer] of [
  ["English", (url) => url, "What is the year end?", "31 March 2026"],
  ["Welsh", welsh, "Beth yw diwedd y flwyddyn?", "31 Mawrth 2026"],
]) {
  test(`a year end that is not the one of the entries is asked, and the answer fills the form, in ${language}`, async ({ page }) => {
    await openAccountsPage(page, urlOf(MICRO_URL), PRECISION.number);
    await chooseFile(page, "accounts.zip", await asAnyPackage(written, { yearEnd: "2026-06-30" }));
    await expect(status(page).locator("legend")).toHaveText(legend, { timeout: 120_000 });
    await expect(page.locator("#periodEnd")).not.toHaveValue("2026-03-31");
    await status(page).getByLabel(answer).focus();
    await page.keyboard.press("Space");
    await status(page).getByRole("button").click();
    await expect(page.locator("#periodEnd")).toHaveValue("2026-03-31", { timeout: 120_000 });
    await expect(status(page).locator("legend")).toHaveCount(0);
  });
}

test("the question of the year end takes the figures of the file before it out", async ({ page }) => {
  await openAccountsPage(page, MICRO_URL, PRECISION.number);
  await chooseFile(page, "accounts.zip", written);
  await expect(page.locator("#currentFixedAssets")).toHaveValue("208990", { timeout: 120_000 });
  await chooseFile(page, "any.zip", await asAnyPackage(written, { yearEnd: null }));
  await expect(status(page)).toContainText("This workbook has no year end.", { timeout: 120_000 });
  await expect(page.locator("#currentFixedAssets")).toHaveValue("0");
});

test("the VAT return shows the warning beside the boxes that it fills", async ({ page }) => {
  await openPage(page, "http://localhost:3000/hmrc/vat/submitVat.html");
  await page.locator("#periodStart").fill("2025-04-01");
  await page.locator("#periodEnd").fill("2025-06-30");
  await chooseFile(page, "accounts.zip", await withTurnoverTypedOver(written, 342700));
  await expect(page.locator("#vatDueSales")).not.toHaveValue("", { timeout: 120_000 });
  await expect(note(page)).toBeVisible();
  await expect(note(page)).toContainText("Your workbook shows turnover of £342,700.00.");
});

test("the VAT return asks for the year end, and the answer fills its boxes", async ({ page }) => {
  await openPage(page, "http://localhost:3000/hmrc/vat/submitVat.html");
  await page.locator("#periodStart").fill("2025-04-01");
  await page.locator("#periodEnd").fill("2025-06-30");
  await chooseFile(page, "any.zip", await asAnyPackage(written, { yearEnd: "2026-06-30" }));
  await expect(status(page).getByText("What is the year end?")).toBeVisible({ timeout: 120_000 });
  await status(page).getByLabel("31 March 2026").check();
  await status(page).getByRole("button").click();
  await expect(page.locator("#vatDueSales")).toHaveValue("16,920.00", { timeout: 120_000 });
  await expect(page.locator("#vatLoadedLine")).toBeFocused();
});

for (const [language, prefix, words] of [
  ["English", "", "accounts.zip is a company's. This form takes a Self Employed, Basic Sole Trader or Taxi Driver package"],
  ["Welsh", "cy/", "Cofnodion cwmni sydd yn accounts.zip."],
]) {
  for (const form of ["selfEmploymentPeriod", "annualSubmission"]) {
    test(`a Company package is refused on ${form} with no question about its year end, in ${language}`, async ({ page }) => {
      await openPage(page, `http://localhost:3000/${prefix}hmrc/itsa/${form}.html`);
      await chooseFile(page, "accounts.zip", await asAnyPackage(written, { yearEnd: "2026-06-30" }));
      await expect(status(page)).toContainText(words, { timeout: 120_000 });
      await chooseFile(page, "accounts.zip", written);
      await expect(status(page)).toContainText(words, { timeout: 120_000 });
    });
  }
}

test.describe("a Self Employed package", () => {
  let selfEmployed;
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    selfEmployed = await withUndatedSales(await writtenPackage("mcp/test/fixtures/brickwork-pro-se-vat"));
  });

  test("shows its warning beside the figures of the quarterly update, until the form is for another period", async ({ page }) => {
    await openPage(page, "http://localhost:3000/hmrc/itsa/selfEmploymentPeriod.html");
    await page.locator("#taxYear").selectOption("2025-26");
    await page.locator("#periodStartDate").fill("2025-04-06");
    await page.locator("#periodEndDate").fill("2025-07-05");
    await chooseFile(page, "accounts.zip", selfEmployed);
    await expect(note(page)).toContainText("1 row of your workbook is not in this form,", { timeout: 120_000 });
    await expect(note(page)).toBeVisible();
    const regions = await page.getByRole("region").evaluateAll((all) => all.map((region) => region.id || region.className));
    await expect(page.getByRole("region", { name: "Figures of the period" }), regions.join()).toHaveCount(1);
    await expect(lineAtSend(page)).toBeVisible();
    expect(await lineAtSend(page).evaluate((line) => line.nextElementSibling.id)).toBe("submitBtn");
    await lineAtSend(page).getByRole("link").click();
    await expect(note(page)).toBeFocused();
    await page.locator("#taxYear").selectOption("2026-27");
    await expect(note(page)).toBeHidden();
    await expect(lineAtSend(page)).toBeHidden();
  });

  test("shows the VAT return's warning again as one line at the button, in Welsh too", async ({ page }) => {
    for (const [prefix, words] of [
      ["", "Read the warning about your workbook above."],
      ["cy/", "Darllenwch y rhybudd am eich gweithlyfr uchod."],
    ]) {
      await openPage(page, `http://localhost:3000/${prefix}hmrc/vat/submitVat.html`);
      await page.locator("#periodStart").fill("2025-04-01");
      await page.locator("#periodEnd").fill("2025-06-30");
      await chooseFile(page, "accounts.zip", selfEmployed);
      await expect(lineAtSend(page)).toHaveText(words, { timeout: 120_000 });
      await expect(note(page)).toBeVisible();
    }
  });
});

for (const [form, url] of FORMS) {
  test(`a DIYA-GL book that holds wages as totals leaves the number of employees on the ${form} to the person`, async ({ page }) => {
    const { book, lines } = loadDiyaGlData("fixtures/diya-gl/precision-code-ltd");
    const [employee] = book.employees;
    book.employees = Object.values(TYPED_WAGES_NAMES).map((name, index) => ({ ...employee, employeeID: String(index + 1), name }));
    await openAccountsPage(page, url, PRECISION.number);
    await expect(page.locator("#averageEmployees")).toHaveValue("0");
    await chooseFile(page, "book.zip", Buffer.from(await writeDiyaGlZip({ book, lines })));
    await expect(status(page)).toContainText(FILLED, { timeout: 120_000 });
    await expect(page.locator("#averageEmployees")).toHaveValue("");
  });
}

test("a year end that the entries do not fit fills nothing, and is asked for again with the reason", async ({ page }) => {
  await openAccountsPage(page, MICRO_URL, PRECISION.number);
  await chooseFile(page, "accounts.zip", await asAnyPackage(written, { yearEnd: "2026-06-30" }));
  await expect(status(page).locator("legend")).toBeVisible({ timeout: 120_000 });
  await status(page).getByLabel("Another year end").check();
  await status(page).getByLabel("The year end", { exact: true }).fill("2025-08-31");
  await status(page).getByRole("button").click();
  await expect(status(page).getByRole("alert")).not.toBeEmpty({ timeout: 120_000 });
  await expect(status(page).locator("legend")).toBeVisible();
  await expect(page.locator("#periodEnd")).not.toHaveValue(/2026-08-31|2025-08-31/);
  await status(page).getByLabel("31 March 2026").check();
  await status(page).getByRole("button").click();
  await expect(page.locator("#periodEnd")).toHaveValue("2026-03-31", { timeout: 120_000 });
  await expect(status(page)).toBeFocused();
});

test("the warning names the lines of the accounts that the Company Tax Return shows, after a change of kind too", async ({ page }) => {
  await openAccountsPage(page, CT600_URL, PRECISION.number);
  await chooseFile(page, "accounts.zip", await withTurnoverTypedOver(written, 342700));
  const [, , microLines] = FORMS[2];
  for (const place of [note(page), atSend(page)]) await expect(place).toContainText(microLines, { timeout: 120_000 });
  await page.locator("#regimeSmall").check();
  for (const place of [note(page), atSend(page)]) {
    await expect(place).toContainText(EVERY_LINE);
    await expect(place).not.toContainText(microLines);
  }
  await page.locator("#regimeMicro").check();
  await expect(note(page)).toContainText(microLines);
});

test("the Company Tax Return says it again above the button that files, and after its saved answers are back", async ({ page }) => {
  await openAccountsPage(page, CT600_URL, PRECISION.number);
  await chooseFile(page, "accounts.zip", await withTurnoverTypedOver(written, 342700));
  await expect(note(page)).toBeVisible({ timeout: 120_000 });
  const said = await note(page).innerText();
  await expect(atSend(page)).toContainText("Your workbook shows turnover of £342,700.00.");
  await expect
    .poll(() => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith("formDraft.ct600.")).length))
    .toBe(1);
  await page.reload();
  await page.locator("#companyNumber").fill(PRECISION.number);
  await page.locator("#companyLookupBtn").click();
  await page.locator("#draftRestoreBtn").click();
  await expect(note(page)).toBeVisible();
  expect(await note(page).innerText()).toBe(said);
  await expect(atSend(page).locator("li")).toHaveCount(4);
});

test("one workbook of a package asks for the zip of the package", async ({ page }) => {
  await openAccountsPage(page, MICRO_URL, PRECISION.number);
  await chooseFile(page, "Sales.xlsx", await workbookOf(written, "Sales.xlsx"));
  await expect(status(page)).toHaveText(
    "Could not import Sales.xlsx. This file is one workbook of a package. Put all the workbooks of the package in one zip file, and " +
      "choose that file. Nothing filled.",
    { timeout: 120_000 },
  );
});
