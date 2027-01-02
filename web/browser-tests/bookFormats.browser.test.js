// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/bookFormats.browser.test.js
// A DIYA-GL book in each format, uploaded to each form, and the average number of employees that a book does not state.

import { expect, test } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import {
  BOOK_FORMATS,
  bookInFormat,
  bytesOfBook,
  KEPT_FIELDS,
  UNKNOWN_NEED,
  unknownFieldsOf,
  withTaxRefund,
  withUnknownFields,
  withUnknownNeed,
} from "@app/test-helpers/bookFormats.js";
import { createSession } from "../../mcp/lib/book-tools.js";
import { prepareMicroEntityAccounts, prepareSmallCompanyAccounts } from "../../mcp/lib/handoff-tools.js";
import { CT600_URL, MICRO_URL, SMALL_URL, chooseFile, openAccountsPage, openPage } from "./booksImportPage.js";
import { openForeignPage } from "./foreignPropertyBooks.js";
import { openSignedInPage } from "./ukPropertyBooks.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const COMPANY_NUMBER = "00000007";
const VAT_URL = "http://localhost:3000/hmrc/vat/submitVat.html";
const COMPANY_FORMS = [
  ["micro-entity accounts", MICRO_URL],
  ["small company accounts", SMALL_URL],
  ["Company Tax Return", CT600_URL],
];

const fileName = (format) => `book-${format.replace("diya-gl/", "")}.json`;

// The card of each form says what it filled and names the file, beside the boxes or in its own line.
async function upload(page, document, name) {
  await chooseFile(page, name, bytesOfBook(document), "application/json");
  const saysSo = page
    .locator("#booksImportStatus, #vatLoadedLine, [data-records-source]")
    .filter({ hasText: name })
    .filter({ hasNotText: "Reading", visible: true });
  await expect(saysSo.first()).toBeVisible({ timeout: 30_000 });
}

async function openQuarterlyForm(page, open, pageName, [startBox, endBox]) {
  await open(page, pageName, { answers: {} });
  await page.locator("#taxYear").selectOption("2025-26");
  await page.locator(startBox).fill("2025-04-06");
  await page.locator(endBox).fill("2025-07-05");
}

const COMPANY_BOXES = { "#averageEmployees": "2", "#directorName": "Rowan Ashby" };
const FORMS = [
  {
    form: "VAT return",
    kind: "company",
    open: async (page) => {
      await openPage(page, VAT_URL);
      await page.locator("#periodStart").fill("2025-04-01");
      await page.locator("#periodEnd").fill("2025-06-30");
    },
    boxes: { "#vatNumber": "123456789", "#vatDueSales": "2,000.00", "#vatReclaimedCurrPeriod": "400.00" },
  },
  ...COMPANY_FORMS.map(([form, url]) => ({
    form,
    kind: "company",
    open: (page) => openAccountsPage(page, url, COMPANY_NUMBER),
    boxes: { ...COMPANY_BOXES, "#currentCalledUpShareCapital": "100" },
  })),
  {
    form: "self-employment quarterly update",
    kind: "sole-trader",
    open: (page) => openQuarterlyForm(page, openSignedInPage, "selfEmploymentPeriod.html", ["#periodStartDate", "#periodEndDate"]),
    boxes: { "#turnover": "5,000.00", "#costOfGoods": "1,000.00" },
  },
  {
    form: "UK property quarterly update",
    kind: "sole-trader",
    open: (page) => openQuarterlyForm(page, openSignedInPage, "ukPropertyPeriod.html", ["#fromDate", "#toDate"]),
    boxes: { "#periodAmount": "900.00", "#repairsAndMaintenance": "150.00" },
  },
  {
    form: "foreign property quarterly update",
    kind: "sole-trader",
    // The two formats before diya-gl/4 have no account for a property abroad.
    formats: BOOK_FORMATS.filter((format) => !["diya-gl/2", "diya-gl/3"].includes(format)),
    open: (page) => openQuarterlyForm(page, openForeignPage, "foreignPropertyPeriod.html", ["#fromDate", "#toDate"]),
    boxes: { "#fp-1-rentAmount": "£500.00" },
  },
];

test.describe("a DIYA-GL book in each format, uploaded to each form", () => {
  for (const { form, kind, formats = BOOK_FORMATS, open, boxes } of FORMS) {
    test(`fills the ${form}`, async ({ page }) => {
      await open(page);
      for (const format of formats) {
        await upload(page, bookInFormat(format, kind), fileName(format));
        for (const [box, value] of Object.entries(boxes)) await expect(page.locator(box), `${format} ${box}`).toHaveValue(value);
      }
    });
  }
});

const keptBooks = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open("diya-gl-books", 1);
        opening.onerror = () => reject(opening.error);
        opening.onsuccess = () => {
          const reading = opening.result.transaction("books").objectStore("books").getAll();
          reading.onsuccess = () => resolve(reading.result.map(({ book }) => book));
        };
      }),
  );

test.describe("a DIYA-GL book with fields that the page does not know", () => {
  for (const { form, kind, open, boxes } of FORMS) {
    test(`fills the ${form} with the figures of a book without them`, async ({ page }) => {
      await open(page);
      await upload(page, withUnknownFields(bookInFormat("diya-gl/5", kind)), "later.json");
      for (const [box, value] of Object.entries(boxes)) await expect(page.locator(box), box).toHaveValue(value);
    });
  }

  test("is kept with them, from the VAT form", async ({ page }) => {
    await FORMS[0].open(page);
    await upload(page, withUnknownFields(bookInFormat("diya-gl/5", "company")), "later.json");
    const [kept] = await keptBooks(page);
    expect(unknownFieldsOf(kept)).toEqual({ ...KEPT_FIELDS, entry: "green" });
  });
});

const ITSA_PAGES = [
  ["selfEmploymentPeriod", openSignedInPage],
  ["selfEmploymentPeriodAmend", openSignedInPage],
  ["annualSubmission", openSignedInPage],
  ["adjustments", openSignedInPage],
  ["cisDeductions", openSignedInPage],
  ["ukPropertyPeriod", openSignedInPage],
  ["ukPropertyPeriodAmend", openSignedInPage],
  ["ukPropertyAnnualSubmission", openSignedInPage],
  ["ukPropertyAdjustments", openSignedInPage],
  ["foreignPropertyPeriod", openForeignPage],
  ["foreignPropertyPeriodAmend", openForeignPage],
  ["foreignPropertyAnnualSubmission", openForeignPage],
  ["foreignPropertyAdjustments", openForeignPage],
];
const EVERY_FORM = [
  ...FORMS.filter(({ kind }) => kind === "company"),
  ...ITSA_PAGES.map(([form, open]) => ({ form, kind: "sole-trader", open: (page) => open(page, `${form}.html`, { answers: {} }) })),
];

test.describe("a DIYA-GL book that needs what the page does not know", () => {
  for (const { form, kind, open } of EVERY_FORM) {
    test(`gives no figure to ${form}, says so, and is kept`, async ({ page }) => {
      await open(page);
      const figures = () =>
        page
          .locator("main input[type=text], main input[type=number], main input:not([type])")
          .evaluateAll((all) => all.map(({ value }) => value));
      await expect(page.locator("#booksImportFile")).toBeAttached();
      const before = await figures();
      await chooseFile(page, "later.json", bytesOfBook(withUnknownNeed(bookInFormat("diya-gl/5", kind))), "application/json");
      await expect(page.locator("#booksImportStatus")).toHaveText(
        `These records use something that this page cannot work out yet: ${UNKNOWN_NEED}. Reload the page. Your records are not changed. Nothing filled.`,
        { timeout: 30_000 },
      );
      expect(await figures()).toEqual(before);
      const [kept] = await keptBooks(page);
      expect(kept.book.documentInfo["diya-gl:needs"]).toEqual({ memberTaxRates: UNKNOWN_NEED });
    });
  }

  test("says so in Welsh", async ({ page }) => {
    await openPage(page, VAT_URL.replace("/hmrc/", "/cy/hmrc/"));
    await chooseFile(page, "later.json", bytesOfBook(withUnknownNeed(bookInFormat("diya-gl/5", "company"))), "application/json");
    await expect(page.locator("#booksImportStatus")).toContainText(
      "Mae’r cofnodion hyn yn defnyddio rhywbeth na all y dudalen hon ei gyfrifo eto",
      {
        timeout: 30_000,
      },
    );
  });
});

test.describe("a payslip with income tax given back", () => {
  // The tax of 90 on the payslip becomes 120 given back, so the company owes 210 less to HMRC and 210 more to the employee.
  const OWED = { "#currentTaxationSocialSecurity": "5521", "#currentTradeCreditors": "4184" };
  const WITHOUT = { "#currentTaxationSocialSecurity": "5731", "#currentTradeCreditors": "3974" };
  for (const [form, url] of COMPANY_FORMS) {
    test(`fills the ${form}`, async ({ page }) => {
      await openAccountsPage(page, url, COMPANY_NUMBER);
      await upload(page, bookInFormat("diya-gl/5", "company"), "tax.json");
      const micro = url === MICRO_URL;
      const check = async (boxes) => {
        if (micro) await expect(page.locator("#currentCreditorsWithinOneYear")).toHaveValue("14093");
        else for (const [box, value] of Object.entries(boxes)) await expect(page.locator(box)).toHaveValue(value);
      };
      await check(WITHOUT);
      await upload(page, withTaxRefund(bookInFormat("diya-gl/5", "company")), "refund.json");
      await check(OWED);
    });
  }
});

test.describe("the average number of employees on a company's forms", () => {
  const withEmployees = (employees) => {
    const document = bookInFormat("diya-gl/5", "company");
    document.book.employees = employees;
    return document;
  };

  for (const [form, url] of COMPANY_FORMS) {
    test(`the ${form}: a book that does not state it empties the box and the form asks, and a book of none fills 0`, async ({ page }) => {
      await openAccountsPage(page, url, COMPANY_NUMBER);
      await upload(page, withEmployees([]), "none.json");
      await expect(page.locator("#averageEmployees")).toHaveValue("0");

      await upload(page, withEmployees(undefined), "unstated.json");
      await expect(page.locator("#averageEmployees")).toHaveValue("");
      await page.locator("#previewBtn").click();
      await expect(page.locator(".error-summary").filter({ visible: true })).toContainText("Enter the average number of employees");
      await expect(page.locator("#previewView")).toBeHidden();
    });
  }

  for (const [form, url, prepare] of [
    ["micro-entity accounts", MICRO_URL, prepareMicroEntityAccounts],
    ["small company accounts", SMALL_URL, prepareSmallCompanyAccounts],
  ]) {
    test(`the ${form}: an assistant's link leaves the box empty for a book that does not state it, and gives 0 for a book of none`, async ({
      page,
    }) => {
      for (const [employees, value] of [
        [undefined, ""],
        [[], "0"],
      ]) {
        const { link } = await prepare({ ...createSession(), ...withEmployees(employees) });
        await page.goto("about:blank");
        await openAccountsPage(page, url + new URL(link).hash, COMPANY_NUMBER);
        await expect(page.locator("#directorName")).toHaveValue("Rowan Ashby", { timeout: 30_000 });
        await expect(page.locator("#averageEmployees")).toHaveValue(value);
        await expect(page.locator("#averageEmployeesPriorYear")).toHaveValue("3");
      }
    });
  }
});
