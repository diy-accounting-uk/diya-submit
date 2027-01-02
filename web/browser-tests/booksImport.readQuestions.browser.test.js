// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/booksImport.readQuestions.browser.test.js
// What the card of a form asks and says of a package that it cannot read as it stands: a workbook that is there twice, a
// workbook that is no file of the package, opening balances that are out, and a package with a tab or a file that is not there.

import { expect, test } from "@playwright/test";
import { InvalidDiyaGlBookError } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { bookInFormat, bytesOfBook } from "@app/test-helpers/bookFormats.js";
import {
  asAnyPackage,
  packagesInFolders,
  withDamagedCopy,
  withForeignWorkbook,
  withOpeningBalancesOut,
  withoutWorkbook,
  withRenamedTab,
  withSecondCopy,
  writtenPackage,
} from "@app/test-helpers/workbookPackages.js";
import { CT600_URL, MICRO_URL, PRECISION, SMALL_URL, chooseFile, openAccountsPage, openPage } from "./booksImportPage.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const VAT_URL = "http://localhost:3000/hmrc/vat/submitVat.html";
const SELF_EMPLOYED_URL = "http://localhost:3000/hmrc/itsa/selfEmploymentPeriod.html";
const LONG = { timeout: 120_000 };
const welsh = (url) => url.replace(/\/(companies-house|hmrc)\//, "/cy/$1/");
const status = (page) => page.locator("#booksImportStatus");
const note = (page) => page.locator("#workbookAgreement");

let written;
let twice;
let other;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  written = await writtenPackage();
  twice = await withSecondCopy(written);
  other = await withSecondCopy(written, { copy: "Purchases.xlsx" });
});
test.beforeEach(() => test.setTimeout(240_000));

async function openVat(page, url = VAT_URL) {
  await openPage(page, url);
  await page.locator("#periodStart").fill("2025-04-01");
  await page.locator("#periodEnd").fill("2025-06-30");
}

for (const [language, urlOf, intro, legend, filled] of [
  [
    "English",
    (url) => url,
    "This zip has 2 copies of Purchases.xlsx.",
    "Which one is right?",
    "for the period 1 April 2025 to 31 March 2026.",
  ],
  ["Welsh", welsh, "Mae gan y zip hwn 2 o gopïau o Purchases.xlsx.", "Pa un sy’n gywir?", "31 Mawrth 2026"],
]) {
  test(`a workbook that is there twice is asked about, and the copy picked fills the accounts, in ${language}`, async ({ page }) => {
    await openAccountsPage(page, urlOf(MICRO_URL), PRECISION.number);
    await chooseFile(page, "accounts.zip", twice);
    await expect(status(page).locator("legend")).toHaveText(legend, LONG);
    await expect(status(page).locator("p").first()).toHaveText(intro);
    await expect(status(page).locator("input:checked")).toHaveCount(0);
    await expect(page.locator("#currentFixedAssets")).toHaveValue("0");
    await status(page).locator("input").first().focus();
    await page.keyboard.press("Space");
    await status(page).getByRole("button").click();
    await expect(page.locator("#currentFixedAssets")).toHaveValue("208990", LONG);
    await expect(status(page)).toContainText(filled);
    await expect(status(page)).toBeFocused();
  });
}

test("each copy gives its own figures to the VAT return", async ({ page }) => {
  await openVat(page);
  const reclaimed = [];
  for (const index of [0, 1]) {
    await chooseFile(page, "accounts.zip", twice);
    await status(page).locator("input").nth(index).check(LONG);
    await status(page).getByRole("button").click();
    await expect(page.locator("#vatLoadedLine")).toBeFocused(LONG);
    reclaimed.push(await page.locator("#vatReclaimedCurrPeriod").inputValue());
  }
  expect(reclaimed[0]).not.toBe(reclaimed[1]);
});

for (const [what, zipOf, intro] of [
  [
    "a whole package that is there twice",
    () => packagesInFolders({ "Accounts": written, "Accounts copy": other }),
    "This zip has 2 packages",
  ],
  ["a copy that does not open beside a good one", () => withDamagedCopy(written), "This zip has 2 copies of Purchases.xlsx."],
]) {
  test(`${what} is asked about on the VAT return, and the one picked fills the boxes`, async ({ page }) => {
    await openVat(page);
    await chooseFile(page, "accounts.zip", await zipOf());
    await expect(status(page).locator("p").first()).toContainText(intro, LONG);
    await status(page).locator("input").first().check();
    await status(page).getByRole("button").click();
    await expect(page.locator("#vatDueSales")).toHaveValue("16,920.00", LONG);
  });
}

for (const [language, urlOf, notUsed] of [
  ["English", (url) => url, "“Purchases(AutoRecovered).xlsx” was not used, because you chose another copy."],
  ["Welsh", welsh, "Ni ddefnyddiwyd “Purchases(AutoRecovered).xlsx”, oherwydd eich bod wedi dewis copi arall."],
]) {
  test(`the VAT return asks for the year end after the copy by keyboard, and names the copy not picked, in ${language}`, async ({
    page,
  }) => {
    await openVat(page, urlOf(VAT_URL));
    const buffer = await withSecondCopy(await asAnyPackage(written, { yearEnd: "2026-06-30" }), { tab: "Month 01" });
    await chooseFile(page, "accounts.zip", buffer);
    await expect(status(page).locator("legend")).toBeVisible(LONG);
    await expect(status(page).locator("input").first()).not.toBeFocused();
    const answerByKeyboard = async () => {
      await page.keyboard.press("Space");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
    };
    await status(page).locator("input").first().focus();
    await answerByKeyboard();
    await expect(status(page).locator('input[value="2026-03-31"]')).toBeFocused(LONG);
    await expect(status(page).locator("input:checked")).toHaveCount(0);
    await answerByKeyboard();
    await expect(page.locator("#vatLoadedLine")).toBeFocused(LONG);
    await expect(page.locator("#vatPeriodNote")).toHaveText(notUsed);

    await chooseFile(page, "accounts.zip", written);
    await expect(page.locator("#vatPeriodNote")).toBeEmpty(LONG);
  });
}

test("the first question takes the focus from the card, and a long name of a file stays inside the note beside the boxes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await openVat(page, welsh(VAT_URL));
  await page.locator("#booksImportChoose").focus();
  await chooseFile(page, "accounts.zip", await withDamagedCopy(twice));
  await expect(status(page).locator("input").first()).toBeFocused(LONG);
  await status(page).locator("input").first().check();
  await status(page).getByRole("button").click();
  const note = page.locator("#vatPeriodNote");
  await expect(note).toContainText("Purchases(AutoRecovered).xlsx", LONG);
  expect(await note.evaluate((line) => line.scrollWidth - line.clientWidth)).toBe(0);
});

test("the answer about a copy is kept while the year end is asked", async ({ page }) => {
  await openAccountsPage(page, MICRO_URL, PRECISION.number);
  await chooseFile(page, "accounts.zip", await withSecondCopy(await asAnyPackage(written, { yearEnd: "2026-06-30" }), { tab: "Month 01" }));
  await status(page).locator("input").first().check(LONG);
  await status(page).getByRole("button").click();
  await expect(status(page).locator("legend")).toHaveText("What is the year end?", LONG);
  await status(page).getByLabel("31 March 2026").check();
  await status(page).getByRole("button").click();
  await expect(page.locator("#periodEnd")).toHaveValue("2026-03-31", LONG);
  await expect(page.locator("#currentFixedAssets")).toHaveValue("208990");
});

test("a Self Employed package with a workbook twice is asked about on the quarterly update", async ({ page }) => {
  await openPage(page, SELF_EMPLOYED_URL);
  await page.locator("#taxYear").selectOption("2025-26");
  await page.locator("#periodEndDate").fill("2025-07-05");
  await chooseFile(page, "accounts.zip", await withSecondCopy(await writtenPackage("mcp/test/fixtures/brickwork-pro-se-vat")));
  await status(page).locator("input").first().check(LONG);
  await status(page).getByRole("button").click();
  await expect(page.locator("#turnover")).toHaveValue("28,050.00", LONG);
});

test("a workbook that is no file of the package is named beside the figures", async ({ page }) => {
  await openAccountsPage(page, MICRO_URL, PRECISION.number);
  await chooseFile(page, "accounts.zip", await withForeignWorkbook(written));
  await expect(note(page)).toHaveText("“Budget.xlsx” was not read, because it is no file of the package.", LONG);
  await expect(page.locator("#currentFixedAssets")).toHaveValue("208990");
});

for (const [form, url] of [
  ["micro-entity accounts", MICRO_URL],
  ["small company accounts", SMALL_URL],
  ["Company Tax Return", CT600_URL],
]) {
  test(`opening balances that are out fill nothing on the ${form}, which says by how much`, async ({ page }) => {
    await openAccountsPage(page, url, PRECISION.number);
    await chooseFile(page, "accounts.zip", await withOpeningBalancesOut(written));
    await expect(status(page)).toHaveText(
      "Your opening balances are 30p out: assets less debts come to £180,802.30, and share capital and reserves to £180,802.00. Correct them in your spreadsheet or your DIYA-GL book and load it again. Nothing filled.",
      LONG,
    );
    await expect(page.locator("#currentFixedAssets")).toHaveValue("0");
  });
}

test("opening balances that are out change no box of the VAT return, which says nothing of them", async ({ page }) => {
  await openVat(page);
  await chooseFile(page, "accounts.zip", await withOpeningBalancesOut(written));
  await expect(page.locator("#vatDueSales")).toHaveValue("16,920.00", LONG);
  await expect(note(page)).toBeHidden();
});

for (const [language, urlOf, gone, renamed] of [
  [
    "English",
    (url) => url,
    "Purchases.xlsx is not in this zip. Put all the workbooks of the package in one zip and load it again.",
    "the sheet “May” is not in Sales.xlsx. If you renamed the sheet, name it “May” again",
  ],
  ["Welsh", welsh, "Nid yw Purchases.xlsx yn y zip hwn.", "nid yw’r ddalen “May” yn Sales.xlsx."],
]) {
  test(`a package with a file or a tab that is not there fills nothing and says which, in ${language}`, async ({ page }) => {
    await openAccountsPage(page, urlOf(MICRO_URL), PRECISION.number);
    await chooseFile(page, "accounts.zip", await withoutWorkbook(written, "Purchases.xlsx"));
    await expect(status(page)).toContainText(gone, LONG);
    await chooseFile(page, "accounts.zip", await withRenamedTab(written));
    await expect(status(page)).toContainText(renamed, LONG);
    await expect(page.locator("#currentFixedAssets")).toHaveValue("0");
  });
}

test("a DIYA-GL book with many faults has a short message, and ten lines at the most behind Details", async ({ page }) => {
  const document = bookInFormat("diya-gl/5", "company");
  document.lines = document.lines.map((line) => ({ ...line, taxCode: "QQ" }));
  expect(document.lines.length).toBeGreaterThan(10);
  await openAccountsPage(page, MICRO_URL, PRECISION.number);
  await chooseFile(page, "faults.json", bytesOfBook(document), "application/json");
  await expect(status(page)).toContainText(new InvalidDiyaGlBookError([]).message.replace(/\.$/, ""), LONG);
  const details = status(page).locator("details");
  await expect(details.locator("li").first()).toBeHidden();
  await details.locator("summary").click();
  await expect(details.locator("li")).toHaveCount(10);
  await expect(details.locator("li").last()).toHaveText(/^and \d+ more$/);
});
