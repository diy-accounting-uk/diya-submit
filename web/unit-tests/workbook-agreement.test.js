// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @vitest-environment happy-dom

// web/unit-tests/workbook-agreement.test.js

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { AGREEMENT_FIGURES } from "@diy-accounting-uk/diya-gl/dist/app/lib/workbook-agreement.js";
import { LEFT_OUT_REASONS } from "@diy-accounting-uk/diya-gl/dist/app/lib/left-out-rows.js";
import { YearEndNotUsableError, YearEndQuestionError } from "@diy-accounting-uk/diya-gl/dist/app/lib/workbook-layouts.js";
import { formLinesOf, showWorkbookAgreement } from "../public/lib/workbook-agreement.js";
import { askYearEnd, readWithYearEnd, yearEndQuestionOf } from "../public/lib/year-end-question.js";

let note;
beforeEach(() => {
  document.body.innerHTML = `<div id="note" hidden></div>`;
  note = document.getElementById("note");
});
const itemsOf = () => [...note.querySelectorAll("li")].map((item) => item.textContent);
const figure = (name, workbook, ours) => ({ name, workbook, ours });
const row = (code, more = {}) => ({ file: "Sales.xlsx", sheet: "Month 01", row: 5, amount: 1200, code, values: {}, ...more });

describe("a final date of trading, which no DIYA-GL book holds", () => {
  const date = row("final-trading-date", {
    file: "Financialaccounts.xlsx",
    sheet: "Business Details",
    row: 24,
    amount: null,
    values: { date: "2025-12-31" },
  });
  const paragraphs = () => [...note.querySelectorAll("p")].map((part) => part.textContent);

  test("typed as a date has nothing to correct, and the person checks the capital allowances", () => {
    showWorkbookAgreement(note, { leftOut: [date] });
    expect(paragraphs()).toEqual([
      "Your spreadsheet has a final date of trading, and we do not use it. There is nothing to correct in the spreadsheet. Capital allowances are worked out in another way for the year in which a trade ends, so check any that you claim:",
    ]);
    expect(itemsOf()).toEqual([
      "Financialaccounts.xlsx, sheet Business Details, row 24: its final date of trading, 31 December 2025, is not in the book",
    ]);
  });

  test("stands apart from a row that the person corrects", () => {
    showWorkbookAgreement(note, { leftOut: [date, row("no-date")] });
    expect(paragraphs()[0]).toContain("1 row of your workbook is not in this form");
    expect(paragraphs()[1]).toContain("There is nothing to correct in the spreadsheet.");
    expect(itemsOf()).toHaveLength(2);
  });

  test("typed as words is a row to correct", () => {
    showWorkbookAgreement(note, { leftOut: [{ ...date, code: "final-trading-date-not-a-date", values: { typed: "end of Dec" } }] });
    expect(paragraphs()[0]).toContain("Correct the row in your spreadsheet and load it again:");
  });
});

describe("the figures of a workbook that differ", () => {
  test("each has the workbook's value and the one worked out", () => {
    showWorkbookAgreement(note, {
      differing: [figure("Turnover", 342700, 341700), figure("Profit before tax", 170563.016, 169563.016), figure("Tax", 1, 0)],
    });
    expect(note.hidden).toBe(false);
    expect(note.textContent).toContain("This form was filled from the entries, not from these accounts.");
    expect(note.textContent).toContain("Compare these figures with your records before you file.");
    expect(itemsOf()).toEqual([
      "Your workbook shows turnover of £342,700.00. We work it out as £341,700.00.",
      "Your workbook shows a profit before tax of £170,563.02. We work it out as £169,563.02.",
      "Your workbook shows Corporation Tax of £1.00. We work it out as £0.00.",
    ]);
  });

  test("a profit beside a loss, and assets beside liabilities, each have their own name", () => {
    showWorkbookAgreement(note, {
      differing: [
        figure("Profit before tax", 100, -50),
        figure("Profit before tax", -100, -50),
        figure("Net assets", -100, 50),
        figure("Expenses", -10, 5),
        figure("Income tax and National Insurance", 1773.5, -1),
      ],
    });
    expect(itemsOf()).toEqual([
      "Your workbook shows a profit before tax of £100.00. We work it out as a loss before tax of £50.00.",
      "Your workbook shows a loss before tax of £100.00. We work it out as £50.00.",
      "Your workbook shows net liabilities of £100.00. We work it out as net assets of £50.00.",
      "Your workbook shows expenses of -£10.00. We work it out as £5.00.",
      "Your workbook shows Income Tax and National Insurance of £1,773.50. We work it out as a refund of tax of £1.00.",
    ]);
  });

  test("every figure that the engine compares has its words", () => {
    const names = new Set(
      Object.values(AGREEMENT_FIGURES)
        .flat()
        .map(([name]) => name),
    );
    showWorkbookAgreement(note, { differing: [...names].map((name) => figure(name, 2, 1)) });
    expect(itemsOf()).toHaveLength(names.size);
  });

  test("the form's own lines are named where it has them, with other operating income beside turnover", () => {
    const fields = document.createElement("div");
    fields.innerHTML = `<input id="currentTurnover" value="339,200" /><input id="currentOtherOperatingIncome" value="2500" />
      <div data-regime="micro" hidden><input id="microCurrentCapitalAndReserves" value="1" /></div>
      <input id="currentCapitalAndReserves" value="304083" />`;
    document.body.append(fields);
    const differing = [figure("Turnover", 342700, 341700), figure("Profit before tax", 2, 1), figure("Net assets", 2, 1)];
    const formLines = formLinesOf(differing);
    showWorkbookAgreement(note, { differing, formLines });
    expect(note.textContent).toContain(
      "This form was filled with turnover of £339,200, other operating income of £2,500 and net assets of £304,083, from the figures that we work out.",
    );
    fields.remove();
    expect(formLinesOf(differing)).toEqual([]);
  });

  test("nothing shows when nothing differs, and the warning before it goes", () => {
    showWorkbookAgreement(note, { differing: [figure("Tax", 1, 0)] });
    showWorkbookAgreement(note, { differing: [], leftOut: [] });
    expect(note.hidden).toBe(true);
    expect(note.textContent).toBe("");
  });
});

describe("what else a package holds", () => {
  test("names the workbooks that are no file of the package", () => {
    showWorkbookAgreement(note, { notRead: ["Our accounts/Budget.xlsx"] });
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe("“Budget.xlsx” was not read, because it is no file of the package.");
    showWorkbookAgreement(note, { notRead: ["a.xlsx", "b.xlsx"] });
    expect(note.textContent).toBe("These were not read, because they are no files of the package: “a.xlsx”, “b.xlsx”.");
    showWorkbookAgreement(note, { notRead: [] });
    expect(note.hidden).toBe(true);
  });
});

describe("the rows that a DIYA-GL book leaves out", () => {
  test("each has its file, tab, row, amount and reason, apart from those that count in a general account", () => {
    showWorkbookAgreement(note, {
      leftOut: [
        row("no-date"),
        row("amount-not-a-number", { amount: null, values: { typed: "tbc" } }),
        row("unknown-letter", { counted: true, values: { letter: "Q", account: "first-kind-of-sale" } }),
      ],
    });
    expect([...note.querySelectorAll("p")].map((line) => line.textContent)).toEqual([
      "2 rows of your workbook are not in this form, so its figures can be too low or too high. Correct the rows in your spreadsheet and load it again:",
      "1 row counts in a general account, because its letter is missing or unknown. Correct the letter in your spreadsheet and load it again:",
    ]);
    expect(itemsOf()).toEqual([
      "Sales.xlsx, sheet Month 01, row 5, £1,200.00 with VAT: it has no date",
      "Sales.xlsx, sheet Month 01, row 5: its amount is “tbc”, which is not a number",
      "Sales.xlsx, sheet Month 01, row 5, £1,200.00 with VAT: its letter is “Q”, which the sheet does not have, so it counts in the first kind of sale",
    ]);
    expect(note.querySelector("[lang]")).toBeNull();
  });

  const VALUES = { lastRow: 89, typed: "tbc", column: "D", caption: "Van", letter: "Q", account: "other-expenses", date: "2026-03-31" };

  test.each(Object.keys(LEFT_OUT_REASONS))("the page says what the engine says of the code %s", (code) => {
    showWorkbookAgreement(note, { leftOut: [row(code, { values: VALUES })] });
    const said = itemsOf()[0].split(" with VAT: ")[1];
    const byEngine = LEFT_OUT_REASONS[code](VALUES)
      .replace(/"([^"]*)"/g, "“$1”")
      .replace("2026-03-31", "31 March 2026");
    expect(said).toBe(byEngine);
  });

  test.each(["other-expenses", "first-kind-of-sale", "other-direct-costs"])("the account %s is named as the engine names it", (account) => {
    showWorkbookAgreement(note, { leftOut: [row("no-letter", { counted: true, values: { account } })] });
    expect(itemsOf()[0]).toContain(LEFT_OUT_REASONS["no-letter"]({ account }));
  });

  test.each([
    ["the sales row with its VAT", [row("no-date")], [figure("Turnover", 341700, 340700)], true],
    ["the sales row without VAT", [row("no-date")], [figure("Turnover", 341900, 340700)], true],
    ["another amount than the row", [row("no-date")], [figure("Turnover", 342700, 340700)], false],
    ["a cost, and a sales row", [row("no-date")], [figure("Turnover", 341700, 340700), figure("Expenses", 9, 1)], false],
    ["a purchase", [row("no-date", { file: "Purchases.xlsx" })], [figure("Expenses", 2000, 1000)], true],
    ["a row of the bank", [row("no-date", { file: "Currentaccount.xlsx" })], [figure("Net assets", 2, 1)], false],
    ["a row in one workbook", [row("no-date", { file: "a.xlsx", sheet: "SalesApr" })], [figure("Turnover", 1200, 0)], true],
  ])("the rows come first, and join the figures when they are the whole difference: %s", (_kind, leftOut, differing, isExplained) => {
    showWorkbookAgreement(note, { leftOut, differing });
    const [first, second] = [...note.querySelectorAll("p")].map((line) => line.textContent);
    expect(first).toContain("1 row of your workbook is not in this form");
    expect(second).toBe(
      isExplained
        ? "The accounts in your workbook have that row, so they differ from the figures that we work out:"
        : "The accounts in your workbook are not the figures that its entries give:",
    );
    expect(note.textContent.includes("typed over")).toBe(!isExplained);
  });

  test.each([
    ["vat", "The nine boxes come from the entries, not from these accounts."],
    ["itsa-annual", "This form takes only your allowances and adjustments from the workbook."],
    ["itsa-quarterly", "This form takes the income and the expenses of its period from the entries, not from these accounts."],
    ["book", "The DIYA-GL book has the entries."],
  ])("says what the %s takes from the workbook", (form, words) => {
    showWorkbookAgreement(note, { differing: [figure("Tax", 5, 1)], form });
    expect(note.textContent).toContain(words);
  });

  test("a page that saves a book says what the book has and what to do before it is used", () => {
    showWorkbookAgreement(note, { leftOut: [row("no-date")], differing: [figure("Net assets", 9, 1)], form: "book" });
    expect(note.textContent).toContain("not in the DIYA-GL book, so its figures can be too low or too high.");
    expect(note.textContent).toContain("The DIYA-GL book has the other entries.");
    expect(note.textContent).toContain("Compare these figures with your records before you use the DIYA-GL book.");
    expect(note.textContent).not.toContain("before you file");
  });

  test("a list of 10 has all its lines", () => {
    showWorkbookAgreement(note, { leftOut: Array.from({ length: 10 }, (_, index) => row("no-date", { row: 5 + index })) });
    expect(itemsOf()).toHaveLength(10);
    expect(itemsOf().at(-1)).toContain("row 14");
  });

  test("a list longer than 10 ends with a count", () => {
    showWorkbookAgreement(note, { leftOut: Array.from({ length: 13 }, (_, index) => row("no-date", { row: 5 + index })) });
    expect(itemsOf()).toHaveLength(10);
    expect(itemsOf().at(-1)).toBe("and 4 more");
  });
});

describe("what the engine knows of a difference", () => {
  const differing = [figure("Tax", 5, 1)];
  const cell = { file: "Financialaccounts.xlsx", sheet: "OpenAccounts", cell: "Q5" };
  const interestTax = { amount: 44.12, ...cell, answer: { sheet: "OpenAccounts", cell: "P8", type: "X" } };

  test("a figure that shows an error has the error in the place of its amount", () => {
    showWorkbookAgreement(note, { differing: [{ ...figure("Net assets", null, 50), error: "#VALUE!" }] });
    expect(itemsOf()).toEqual(["Your workbook shows the error #VALUE! for net assets. We work it out as £50.00."]);
    expect(note.textContent).toContain("For an error, look for words typed where an amount goes");
    expect(note.textContent).not.toMatch(/typed over|null/);
  });

  test("its causes are named, and the advice on a formula stands when they are not the whole", () => {
    const unread = [{ name: "losses brought forward", amount: 1000, ...cell }];
    showWorkbookAgreement(note, { differing, causes: { interestTax, unread, explainsAll: true } });
    expect(note.textContent).toContain("The workbook counts £1,000.00 of losses brought forward, in OpenAccounts!Q5,");
    expect(note.textContent).toContain("added £44.12 of tax to the bank interest");
    expect(note.textContent).toContain("so type X in OpenAccounts!P8, save the workbook and load it again.");
    expect(note.textContent).not.toContain("typed over");
    const cleared = { ...interestTax, answer: { ...interestTax.answer, type: "" } };
    showWorkbookAgreement(note, { differing, causes: { interestTax: cleared, unread: [], explainsAll: false } });
    expect(note.textContent).toContain("so clear OpenAccounts!P8,");
    expect(note.textContent).toContain("typed over");
  });
});

describe("the year end question", () => {
  const between = YearEndQuestionError.between("2026-06-30", "2026-03-31", true);
  const press = () => note.querySelector("button").click();
  const choose = (value) => note.querySelector(`input[value="${value}"]`).click();
  const daysOf = () => [...note.querySelectorAll("input[type=radio]")].map((input) => input.value);

  test("is asked for its own error alone", () => {
    expect(yearEndQuestionOf(between)).toMatchObject({ kind: "year-end", stated: "2026-06-30", suggested: "2026-03-31" });
    expect(yearEndQuestionOf(new Error("another"))).toBeNull();
  });

  test("offers the year end of the entries and the one in the workbook", () => {
    const given = [];
    askYearEnd(note, yearEndQuestionOf(between), ({ yearEnd }) => given.push(yearEnd));
    expect(note.textContent).toContain("a year end of 30 June 2026, but the dates of its entries are those of a year to 31 March 2026.");
    expect(note.querySelector("legend").textContent).toBe("Which year end is right?");
    expect(daysOf()).toEqual(["2026-03-31", "2026-06-30", "other"]);
    choose("2026-06-30");
    press();
    expect(given).toEqual(["2026-06-30"]);
  });

  test("another year end is needed before it is an answer", () => {
    const given = [];
    askYearEnd(note, yearEndQuestionOf(between), ({ yearEnd }) => given.push(yearEnd));
    choose("other");
    press();
    expect(note.textContent).toContain("Enter the whole date, such as 31 March 2026.");
    expect(note.querySelector("#yearEndOther").getAttribute("aria-invalid")).toBe("true");
    note.querySelector("#yearEndOther").value = "2026-04-30";
    press();
    expect(given).toEqual(["2026-04-30"]);
  });

  test.each([
    ["one that does not fit", YearEndQuestionError.between("2026-06-30", "2026-03-31", false), "2026-03-31"],
    ["none", YearEndQuestionError.between(null, "2026-04-30", false), "2026-04-30"],
    ["one with no dates to compare", YearEndQuestionError.withoutDates("2026-04-30"), "2026-04-30"],
    ["one inside a month", YearEndQuestionError.withinMonth("2026-03-15", "2026-03-31"), "2026-03-31"],
  ])("a workbook with %s offers the suggested one alone, in the page's own words", (_kind, error, day) => {
    askYearEnd(note, yearEndQuestionOf(error), () => {});
    expect(note.querySelector("legend").textContent).toBe("What is the year end?");
    expect(daysOf()).toEqual([day, "other"]);
    expect(note.querySelector("[lang]")).toBeNull();
    expect(error.message).toBe(`${note.querySelector("#recordsQuestionIntro").textContent} What is the year end?`);
  });

  test.each([
    YearEndNotUsableError.withoutEntries("2025-08-31", ["2025-04-01", "2026-03-31"]),
    YearEndNotUsableError.withoutEntries("2025-08-31", ["2025-04-01"]),
    YearEndNotUsableError.withinMonth("2026-03-15", "2026-03-31"),
  ])("an answer that the engine refuses is asked for again, in the reader's language: %s", async (refusal) => {
    const refused = await readWithYearEnd(() => Promise.reject(refusal), { question: yearEndQuestionOf(between) }).catch(
      (caught) => caught,
    );
    expect(yearEndQuestionOf(refused).problem).toBe(refusal.message);
    vi.stubGlobal("siteText", (id) => id);
    const inWelsh = await readWithYearEnd(() => Promise.reject(refusal), { question: yearEndQuestionOf(between) }).catch(
      (caught) => caught,
    );
    vi.unstubAllGlobals();
    expect(yearEndQuestionOf(inWelsh).problem).toMatch(/^workbook\.year-end-refused/);
    askYearEnd(note, yearEndQuestionOf(refused), () => {});
    expect(note.querySelector("[role=alert]").textContent).toBe(refusal.message);
    expect(document.activeElement).toBe(note.querySelector("input"));
  });

  test("a refusal with no question before it stays a refusal", async () => {
    const refusal = YearEndNotUsableError.withinMonth("2026-03-15", "2026-03-31");
    await expect(readWithYearEnd(() => Promise.reject(refusal))).rejects.toBe(refusal);
  });
});
