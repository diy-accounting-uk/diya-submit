// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/companyEmployees.browser.test.js
// The average number of employees on a company's forms: the accounts forms ask for it in both years, and each form asks
// for it when the size of a book's company turns on it.

import { expect, test } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { buildMicroEntityAccounts } from "@app/services/microEntityAccountsIxbrl.js";
import { buildSmallCompanyAccounts } from "@app/services/smallCompanyAccountsIxbrl.js";
import { SMALL_COMPANY_NOTES_CASE_INPUT } from "@app/test-helpers/accountsDocumentCases.js";
import { bookInFormat } from "@app/test-helpers/bookFormats.js";
import { createSession } from "../../mcp/lib/book-tools.js";
import { prepareCompanyTaxReturn, prepareMicroEntityAccounts } from "../../mcp/lib/handoff-tools.js";
import { CT600_URL, MICRO_URL, SMALL_URL, openAccountsPage } from "./booksImportPage.js";
import { bank, bookFile, choose, cost, sale } from "./companyBook.js";
import { completeTheAnswersTheBookLeaves } from "./companyTaxReturnForm.js";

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

const MICRO_YEAR = {
  fixedAssets: 1000,
  currentAssets: 5000,
  creditorsWithinOneYear: 2000,
  creditorsAfterOneYear: 0,
  calledUpShareCapital: 100,
  profitAndLossAccount: 3900,
  capitalAndReserves: 4000,
};
const MICRO_ENTITY_CASE_INPUT = {
  companyNumber: COMPANY_NUMBER,
  companyName: "Precision Code Ltd",
  registeredOffice: { addressLine1: "1 Test Street", cityOrTown: "London", postalCode: "EC1A 1AA" },
  periodStart: "2025-04-01",
  periodEnd: "2026-03-31",
  directorName: "Rowan Ashby",
  dateOfApproval: "2026-06-30",
  balanceSheet: { current: MICRO_YEAR, prior: MICRO_YEAR },
  statementsAccepted: {
    section477Exemption: true,
    membersNotRequiredAudit: true,
    directorsResponsibilities: true,
    microEntityProvisions: true,
  },
  goingConcernBasis: "going-concern",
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
      const status = await cardAfter(page, OVER_MICRO_TURNOVER);
      const question = status.locator("p");
      await expect(question).toHaveCount(1);
      await expect(question).toContainText(WORDS[language].unstated);
      const ofFill = await status.evaluate((card) => card.firstChild.textContent);
      expect(ofFill, "what was filled").not.toContain(WORDS[language].unstated);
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
  const [above, below] = await status.evaluate((card) => {
    const list = card.querySelector("ul").getBoundingClientRect();
    const words = (node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect();
    };
    const { previousSibling, nextSibling } = card.querySelector("ul");
    return [list.top - words(previousSibling).bottom, words(nextSibling).top - list.bottom];
  });
  expect(above, "between the words and the list").toBeGreaterThan(7);
  expect(below, "between the list and the words").toBeGreaterThan(7);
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

test.describe("the previous year's employees on the tax return", () => {
  const THIS_YEAR = "#averageEmployees";
  const LAST_YEAR = "#averageEmployeesPriorYear";
  const askOf = (page, language) => page.locator("#ct600-error-summary").getByRole("link", { name: WORDS[language].asks[1], exact: true });
  // What the page would send: the preview's request, which the return and the accounts at Companies House both come from.
  async function requestOf(page) {
    const sent = page.waitForRequest((request) => request.method() === "POST" && /\/hmrc\/ct\//.test(request.url()));
    await page.locator("#previewBtn").click();
    return (await sent).postDataJSON();
  }

  for (const language of ["en", "cy"]) {
    test(`is asked for in both kinds of accounts (${language})`, async ({ page }) => {
      await openForm(page, CT600_URL, language);
      await expect(page.locator(LAST_YEAR)).toHaveValue("");
      for (const regime of ["#regimeMicro", "#regimeSmall"]) {
        await page.locator(regime).check();
        await page.locator(LAST_YEAR).fill("");
        await page.locator("#previewBtn").click();
        await expect(askOf(page, language), regime).toBeVisible();
        await page.locator(LAST_YEAR).fill("0");
        await page.locator("#previewBtn").click();
        await expect(askOf(page, language), regime).toHaveCount(0);
      }
    });
  }

  test("first accounts show no box for it and ask for nothing", async ({ page }) => {
    await openAccountsPage(page, CT600_URL, COMPANY_NUMBER, { dateOfCreation: "2025-04-01" });
    await page.locator("#periodStart").fill("2025-04-01");
    await page.locator("#periodEnd").fill("2026-03-31");
    await expect(page.locator(LAST_YEAR)).toBeHidden();
    await page.locator("#previewBtn").click();
    await expect(page.locator("#ct600-error-summary")).toBeVisible();
    await expect(askOf(page, "en")).toHaveCount(0);
  });

  for (const regime of ["micro", "small"]) {
    test(`goes from a book through the ${regime} accounts' review into the request, and comes back from a draft`, async ({ page }) => {
      await openForm(page, CT600_URL);
      const document = bookInFormat("diya-gl/5", "company");
      await choose(page, Buffer.from(JSON.stringify(document)), BOOK);
      await expect(page.locator(LAST_YEAR)).toHaveValue("3", { timeout: 60_000 });
      await page.locator(regime === "micro" ? "#regimeMicro" : "#regimeSmall").check();
      await completeTheAnswersTheBookLeaves(page, { regime });
      expect(await requestOf(page)).toMatchObject({ averageEmployees: 2, priorAverageEmployees: 3 });
    });
  }

  test("a link of an assistant gives both years, and a book that states no previous year leaves the box to the person", async ({
    page,
  }) => {
    const document = bookInFormat("diya-gl/5", "company");
    const { link } = await prepareCompanyTaxReturn({ ...createSession(), ...document });
    await openAccountsPage(page, CT600_URL + new URL(link).hash, COMPANY_NUMBER);
    await expect(page.locator(THIS_YEAR)).toHaveValue("2", { timeout: 30_000 });
    await expect(page.locator(LAST_YEAR)).toHaveValue("3");

    delete document.book["diya-gl:priorYear"];
    await choose(page, Buffer.from(JSON.stringify(document)), BOOK);
    await expect(page.locator("#booksImportStatus")).toContainText(`from ${BOOK} for the period`, { timeout: 60_000 });
    await expect(page.locator(LAST_YEAR)).toHaveValue("");
  });

  for (const [regime, build, accounts] of [
    ["micro-entity", buildMicroEntityAccounts, MICRO_ENTITY_CASE_INPUT],
    ["small company", buildSmallCompanyAccounts, SMALL_COMPANY_NOTES_CASE_INPUT],
  ]) {
    test(`is filled from a ${regime} accounts document that states it`, async ({ page }) => {
      const input = { ...accounts, averageNumberOfEmployees: 5, priorAverageNumberOfEmployees: 4 };
      await openAccountsPage(page, CT600_URL, input.companyNumber);
      await page.locator("#booksImportFile").setInputFiles({
        name: "accounts.xhtml",
        mimeType: "application/xhtml+xml",
        buffer: Buffer.from(build(input)),
      });
      await expect(page.locator(THIS_YEAR)).toHaveValue("5", { timeout: 60_000 });
      await expect(page.locator(LAST_YEAR)).toHaveValue("4");
    });
  }

  for (const [kind, values, restored] of [
    ["saved when the box started at 0 comes back with the box empty", { averageEmployees: "0" }, ""],
    ["saved then with another number keeps it", { averageEmployees: "4" }, "4"],
    ["saved from now on keeps a typed 0", { averageEmployees: "0", averageEmployeesPriorYear: "" }, "0"],
  ]) {
    test(`a draft ${kind}, and every other answer stays`, async ({ page }) => {
      const now = Date.now();
      const draft = {
        journey: "ct600",
        companyNumber: COMPANY_NUMBER,
        period: { periodStart: "2025-04-01", periodEnd: "2026-03-31" },
        values: { periodStart: "2025-04-01", periodEnd: "2026-03-31", tradeName: "Kept trade", microCurrentTurnover: "1234", ...values },
        savedAt: new Date(now - 60_000).toISOString(),
        expiresAt: new Date(now + 86_400_000).toISOString(),
      };
      await page.addInitScript(
        ([key, record]) => localStorage.getItem(key) ?? localStorage.setItem(key, record),
        [`formDraft.ct600.user1.${COMPANY_NUMBER}`, JSON.stringify(draft)],
      );
      await openForm(page, CT600_URL);
      await page.locator("#draftRestoreBtn").click();
      await expect(page.locator("#tradeName")).toHaveValue("Kept trade");
      await expect(page.locator("#microCurrentTurnover")).toHaveValue("1234");
      await expect(page.locator(THIS_YEAR)).toHaveValue(restored);
    });
  }

  test("a 0 that the person types is in the draft that the page saves, and comes back", async ({ page }) => {
    await openForm(page, CT600_URL);
    await page.locator(THIS_YEAR).fill("0");
    await page.locator("#tradeName").fill("Kept trade");
    await expect
      .poll(() =>
        page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}").values?.tradeName, `formDraft.ct600.user1.${COMPANY_NUMBER}`),
      )
      .toBe("Kept trade");
    await openForm(page, CT600_URL);
    await page.locator("#draftRestoreBtn").click();
    await expect(page.locator("#tradeName")).toHaveValue("Kept trade");
    await expect(page.locator(THIS_YEAR)).toHaveValue("0");
  });
});
