// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/fileCompanyTaxReturn.bookFill.browser.test.js
// A DIYA-GL book fills the Company Tax Return with one working of the form, which leaves the form as a working after
// each field does.

import { test, expect } from "@playwright/test";
import { LADDER_BOOKS } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-sample-ladder.js";
import { writeBookJson } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { bank, bookFile, cost, fill, open, sale } from "./companyBook.js";
import { LOAN_BOOK_DIRECTORY, zippedPrecisionCodeBook } from "./companyTaxReturnForm.js";

const startsOn = (day) => (book) => {
  book.documentInfo.periodCoveredStart = day;
};
const onePeriod = () => bookFile([sale("2025-05-01", 90000), cost("2025-05-02", "legal-and-professional", 1000)]);
const withLoss = () => bookFile([sale("2025-05-01", 1000), cost("2025-05-02", "legal-and-professional", 21000)]);
const longPeriod = () =>
  bookFile([sale("2025-02-01", 15000), sale("2025-11-01", 60000), sale("2026-03-01", 15000)], { set: startsOn("2025-01-01") });
const longPeriodWithLoss = () =>
  bookFile([sale("2025-02-01", 30000), cost("2026-02-01", "legal-and-professional", 50000)], { set: startsOn("2025-01-01") });
const drawnByDirector = () => bookFile([sale("2025-05-01", 90000), bank("2025-05-03", "DLA", "C", 12000)], {});
function companyOfTheLadder() {
  const { book, lines } = structuredClone(LADDER_BOOKS["cheese-shop-l5"]);
  book.entityInformation["diya-gl:companyNumber"] = "00000007";
  return Buffer.from(writeBookJson(book, lines), "utf8");
}

const countWorkings = (page) =>
  page.evaluate(() => {
    const form = document.getElementById("returnForm");
    const find = form.querySelectorAll.bind(form);
    globalThis.workings = 0;
    globalThis.workingsOfFill = [];
    form.querySelectorAll = (selector) => {
      if (selector === ".long-only") globalThis.workings += 1;
      return find(selector);
    };
    let before = 0;
    form.addEventListener("entriesapplying", () => (before = globalThis.workings));
    form.addEventListener("entriesapplied", () => globalThis.workingsOfFill.push(globalThis.workings - before));
  });

// Ends the hold as soon as it starts, so that the page works the form out after each field.
const workAfterEachField = (page) =>
  page.evaluate(() => {
    const form = document.getElementById("returnForm");
    form.addEventListener("entriesapplying", () => form.dispatchEvent(new CustomEvent("entriesapplied")));
  });

/**
 * All that the form and the card say: each element's attributes, own text, value, tick and state. Two traces of an error
 * that has gone, which nobody sees or hears, are left out: an empty class, and the reason for no worked tax while the
 * tax shows in its place.
 */
const stateOfForm = (page) =>
  page.evaluate(() =>
    [document.getElementById("formView"), ...document.querySelectorAll("#formView *")].map((node) => {
      const attributes = [...node.attributes]
        .filter(({ name, value }) => name !== "class" || value !== "")
        .map(({ name, value }) => `${name}=${value}`)
        .sort();
      const isReasonReplaced = node.id === "workedTaxEmpty" && node.style.display === "none";
      const text = [...(isReasonReplaced ? [] : node.childNodes)]
        .filter(({ nodeType }) => nodeType === Node.TEXT_NODE)
        .map(({ data }) => data);
      const held = "value" in node && node.tagName !== "LI" ? [`holds ${node.type === "file" ? "a file" : node.value}`] : [];
      return [node.tagName, ...attributes, ...text, ...held, `ticked ${node.checked}`, `drawn ${node.checkVisibility()}`].join(" | ");
    }),
  );

// Each form has a browser context of its own: the form saves its answers as they change, and offers them to the next form.
async function filledForm(browser, books, { eachField = false, before = async () => {} } = {}) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await open(page, "tax");
  await before(page);
  if (eachField) await workAfterEachField(page);
  await countWorkings(page);
  for (const [index, book] of books.entries()) await fill(page, book, `book-${index}.${book[0] === 0x50 ? "zip" : "json"}`);
  await page.waitForLoadState("networkidle");
  const result = { state: await stateOfForm(page), workings: await page.evaluate(() => globalThis.workingsOfFill) };
  await context.close();
  return result;
}

const CASES = [
  ["a book of one accounting period", async () => [onePeriod()]],
  ["a book with a loss", async () => [withLoss()]],
  ["a long period with two returns", async () => [longPeriod()]],
  ["a long period whose second return makes a loss", async () => [longPeriodWithLoss()]],
  ["a book with a loan to a director", async () => [await zippedPrecisionCodeBook(LOAN_BOOK_DIRECTORY)]],
  ["the ladder's company book", async () => [companyOfTheLadder()]],
  ["a book of one period after a long period with two returns", async () => [longPeriodWithLoss(), onePeriod()]],
  [
    "a book with a loss after the person answered and left a wrong figure",
    async () => [withLoss()],
    async (page) => {
      await page.locator("#utr").fill("12");
      await page.locator("#utr").blur();
      await page.locator("#currentTurnover").fill("-5");
      await page.locator("#currentTurnover").blur();
    },
  ],
];

for (const [name, books, before] of CASES) {
  test(`${name} fills the form with one working, to the state that a working after each field gives`, async ({ browser }) => {
    const files = await books();
    const once = await filledForm(browser, files, { before });
    const eachField = await filledForm(browser, files, { before, eachField: true });
    expect(once.workings[0]).toBe(1);
    expect(Math.max(...eachField.workings)).toBeGreaterThan(50);
    expect(once.state.length).toBeGreaterThan(500);
    expect(once.state).toEqual(eachField.state);
  });
}

test("the form works out after each field that a person types in once a book has filled it", async ({ page }) => {
  await open(page, "tax");
  await fill(page, onePeriod());
  await countWorkings(page);
  await page.locator("#regimeSmall").check();
  const before = await page.evaluate(() => globalThis.workings);
  await page.locator("#donations").evaluate((node) => (node.closest("details") ? (node.closest("details").open = true) : null));
  await page.locator("#donations").fill("100");
  expect(await page.evaluate(() => globalThis.workings)).toBeGreaterThan(before);
});
