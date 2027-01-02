// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/companyEmployees.browser.test.js
// The average number of employees on a company's forms: the accounts forms ask for it in both years, and each form asks
// for it when the size of a book's company turns on it.

import { expect, test } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { bookInFormat } from "@app/test-helpers/bookFormats.js";
import { createSession } from "../../mcp/lib/book-tools.js";
import { prepareMicroEntityAccounts } from "../../mcp/lib/handoff-tools.js";
import { CT600_URL, MICRO_URL, SMALL_URL, openAccountsPage } from "./booksImportPage.js";
import { bank, bookFile, choose, cost, sale } from "./companyBook.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const COMPANY_NUMBER = "00000007";
const BOOK = "book.json";

const WORDS = {
  en: {
    path: "",
    returnAsks: "Enter the average number of employees as a whole number",
    asks: ["Enter the average number of employees", "Enter the average number of employees in the previous period"],
    unstated: `${BOOK} does not say how many employees the company had, and its size turns on that number.`,
  },
  cy: {
    path: "/cy",
    returnAsks: "Nodwch nifer cyfartalog y gweithwyr fel rhif cyfan",
    asks: ["Nodwch nifer cyfartalog y gweithwyr", "Nodwch nifer cyfartalog y gweithwyr yn y cyfnod blaenorol"],
    unstated: `Nid yw ${BOOK} yn dweud faint o weithwyr oedd gan y cwmni, ac mae ei faint yn dibynnu ar y nifer hwnnw.`,
  },
};

const ACCOUNTS_FORMS = [
  ["micro-entity accounts", MICRO_URL],
  ["small company accounts", SMALL_URL],
];

/** A year's trade that is paid for, so that the balance sheet holds what the sales leave after the costs. */
const tradeOf = (sales, costs) => [
  sale("2025-05-01", sales),
  bank("2025-05-20", "DR", "D", sales),
  cost("2025-05-02", "advertising", costs),
  bank("2025-05-21", "CR", "C", costs),
];
const withEmployees = (count) => (book) => {
  book.employees = Array.from({ length: count }, (_, index) => ({
    employeeID: String(index + 1),
    name: `Person ${index + 1}`,
    grossPay: 1000,
    payFrequency: "monthly",
    taxCode: "1257L",
  }));
};

const OVER_MICRO_TURNOVER = tradeOf(1_200_000, 1_000_000);
const OVER_SMALL_TURNOVER = tradeOf(16_000_000, 15_900_000);

async function openForm(page, url, language = "en") {
  await page.addInitScript((choice) => localStorage.setItem("siteLanguage", choice), language);
  await openAccountsPage(page, url.replace("/companies-house/", `${WORDS[language].path}/companies-house/`), COMPANY_NUMBER);
}

async function cardAfter(page, lines, options) {
  await choose(page, bookFile(lines, options), BOOK);
  const status = page.locator("#booksImportStatus");
  await expect(status).toContainText(/Filled|Llenwyd|Nothing filled/, { timeout: 60_000 });
  return status;
}

for (const language of ["en", "cy"]) {
  for (const [form, url] of ACCOUNTS_FORMS) {
    test(`the ${form} start with no number of employees in either year, and ask for both (${language})`, async ({ page }) => {
      await openForm(page, url, language);
      const boxes = [page.locator("#averageEmployees"), page.locator("#averageEmployeesPriorYear")];
      for (const box of boxes) await expect(box).toHaveValue("");
      await page.locator("#previewBtn").click();
      const summary = page.locator("#form-error-summary");
      for (const text of WORDS[language].asks) await expect(summary.getByRole("link", { name: text, exact: true })).toBeVisible();

      for (const box of boxes) await box.fill("0");
      await page.locator("#previewBtn").click();
      for (const text of WORDS[language].asks) await expect(summary.getByRole("link", { name: text, exact: true })).toHaveCount(0);
      await expect(page.locator("#previewView")).toBeHidden();
    });
  }

  test(`the tax return starts with no number of employees, and asks for it on each path (${language})`, async ({ page }) => {
    await openForm(page, CT600_URL, language);
    const box = page.locator("#averageEmployees");
    const ask = page.locator("#ct600-error-summary").getByRole("link", { name: WORDS[language].returnAsks, exact: true });
    await expect(box).toHaveValue("");
    for (const regime of ["#regimeMicro", "#regimeSmall"]) {
      for (const sendTo of ["#sendToHmrc", "#sendToBoth"]) {
        await page.locator(regime).check();
        await page.locator(sendTo).check();
        await box.fill("");
        await page.locator("#previewBtn").click();
        await expect(ask, `${regime} ${sendTo}`).toBeVisible();
        await box.fill("0");
        await page.locator("#previewBtn").click();
        await expect(ask, `${regime} ${sendTo}`).toHaveCount(0);
        await expect(page.locator("#previewView")).toBeHidden();
      }
    }
  });

  test(`the micro-entity form and the tax return ask when the size turns on the employees (${language})`, async ({ page }) => {
    for (const url of [MICRO_URL, CT600_URL]) {
      await openForm(page, url, language);
      await expect(await cardAfter(page, OVER_MICRO_TURNOVER)).toContainText(WORDS[language].unstated);
      await expect(page.locator("#averageEmployees")).toHaveValue("");
    }
  });
}

test("the forms do not ask when the book states the employees, or when the size is the same for every number", async ({ page }) => {
  const asks = WORDS.en.unstated;
  await openForm(page, MICRO_URL);
  await expect(await cardAfter(page, tradeOf(1000, 100))).not.toContainText(asks);
  const few = await cardAfter(page, OVER_MICRO_TURNOVER, { set: withEmployees(10) });
  await expect(page.locator("#averageEmployees")).toHaveValue("10");
  await expect(few).not.toContainText(asks);
  await expect(few).not.toContainText("over the micro-entity limits");
  await expect(await cardAfter(page, OVER_MICRO_TURNOVER, { set: withEmployees(11) })).toContainText("over the micro-entity limits");
});

test("the small company form asks only when a number would make the company a larger one", async ({ page }) => {
  await openForm(page, SMALL_URL);
  await expect(await cardAfter(page, OVER_MICRO_TURNOVER)).not.toContainText(WORDS.en.unstated);
  const status = await cardAfter(page, OVER_SMALL_TURNOVER);
  await expect(status).toContainText(WORDS.en.unstated);
  await expect(status).toContainText(
    "With 10 or fewer it is a micro-entity, and with 11 to 50 a small company. With more it is a larger one",
  );
});

test("a link for the micro-entity form counts last year's turnover in the size, as the book itself does", async ({ page }) => {
  const document = bookInFormat("diya-gl/5", "company");
  const lastYear = document.book["diya-gl:priorYear"];
  lastYear.averageEmployees = 11;
  lastYear.profitAndLoss.salesTurnover = 1_200_000;
  const { link } = await prepareMicroEntityAccounts({ ...createSession(), ...document });
  await openAccountsPage(page, MICRO_URL + new URL(link).hash, COMPANY_NUMBER);
  const status = page.locator("#booksImportStatus");
  await expect(status).toContainText("over the micro-entity limits this year, or was last year", { timeout: 30_000 });
  await expect(status).toContainText("The book's previous year holds the figures entered for it.");
  await expect(page.locator("#averageEmployeesPriorYear")).toHaveValue("11");
});
