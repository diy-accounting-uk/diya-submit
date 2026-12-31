// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/quarterlyBookPeriods.browser.test.js
// The quarterly update form and a DIYA-GL book whose year is not the tax year: it fills the updates that the book's
// dates cover in full, and says why it fills none of the others.

import { test, expect } from "@playwright/test";
import { buildNewBook } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-new-book.js";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

function bookFile({ product = "bst", saleDates = ["2026-06-04"], ...more }) {
  const book = buildNewBook({ product, businessName: "Alder Joinery", ...more });
  const sale = {
    sourceJournalID: "sales",
    accountMainID: "sales-product-a",
    amount: 500,
    amountCurrency: "GBP",
  };
  const lines = saleDates.map((postingDate, index) => ({ entryNumber: `S${index + 1}`, postingDate, ...sale }));
  const text = JSON.stringify({ format: "diya-gl", version: 1, product, book, lines });
  return { name: "alder.json", mimeType: "application/json", buffer: Buffer.from(text) };
}

async function load(page, book, periodEnd) {
  await serveRealSite(page, { signedIn: true });
  await page.goto(`${SITE_ORIGIN}/hmrc/itsa/selfEmploymentPeriod.html`, { waitUntil: "load" });
  if (periodEnd) await page.locator("#periodEndDate").fill(periodEnd);
  await page.locator("#booksImportFile").setInputFiles(bookFile(book));
}
const status = (page) => page.locator("#booksImportStatus");

test("a year to December fills the update that it covers", async ({ page }) => {
  await load(page, { yearEnd: "2026-12-31" }, "2026-07-05");
  await expect(status(page)).toContainText("for the period ending 5 July 2026");
  await expect(page.locator("#turnover")).toHaveValue("500.00");
});

test("a year to December says why it fills no update that runs past it", async ({ page }) => {
  await load(page, { yearEnd: "2026-12-31" }, "2027-01-05");
  await expect(status(page)).toHaveText(/The rest of the update's records are in another book, .* Nothing filled\.$/);
  await expect(page.locator("#turnover")).toHaveValue("");
});

test("a book that covers no update in full says why, with no period end on the form", async ({ page }) => {
  await load(page, { yearEnd: "2026-06-30" });
  await expect(status(page)).toHaveText(/^The update covers 6 April 2026 to 5 July 2026, .* Nothing filled\.$/);
});

const EARLY_APRIL = "Your records start on 1 April 2026, so the figures also hold your entries dated 2 April 2026 to 5 April 2026.";
const saleDates = ["2026-04-02", "2026-04-05", "2026-06-04"];

test("a year to 31 March fills the first update with the days before 6 April, and says so", async ({ page }) => {
  await load(page, { yearEnd: "2027-03-31", saleDates }, "2026-07-05");
  await expect(status(page)).toContainText(EARLY_APRIL);
  await expect(status(page)).toContainText("HMRC says to use calendar update periods for such accounts");
  await expect(page.locator("#turnover")).toHaveValue("1,500.00");
});

test("a year to 31 March fills a calendar update from 1 April, with nothing to say of the days", async ({ page }) => {
  await load(page, { yearEnd: "2027-03-31", saleDates }, "2026-06-30");
  await expect(page.locator("#periodStartDate")).toHaveValue("2026-04-01");
  await expect(page.locator("#turnover")).toHaveValue("1,500.00");
  await expect(status(page)).not.toContainText("Your records start on");
});

test("a year to 31 March with no entry before 6 April has nothing to say of the days", async ({ page }) => {
  await load(page, { yearEnd: "2027-03-31" }, "2026-07-05");
  await expect(page.locator("#turnover")).toHaveValue("500.00");
  await expect(status(page)).not.toContainText("Your records start on");
});

test("a partnership's book fills nothing, and the form says whose return it is", async ({ page }) => {
  await load(page, { product: "se", yearEnd: "2027-04-05", businessStructure: "partnership" }, "2026-07-05");
  await expect(status(page)).toContainText("The partnership sends its own tax return");
  await expect(page.locator("#turnover")).toHaveValue("");
});
