// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @vitest-environment happy-dom

// web/unit-tests/read-refusals.test.js
// What a page says when the diya-gl package does not read a file, and what it asks when a zip has a workbook twice. Each error is the package's own.

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { UnknownNeedError } from "@diy-accounting-uk/diya-gl/dist/app/lib/book-needs.js";
import { InvalidDiyaGlBookError, XlsBookSourceError } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { RenamedFilesError, SecondCopyError, UnreadableWorkbookError } from "@diy-accounting-uk/diya-gl/dist/app/lib/second-copies.js";
import { OlderPackageError } from "@diy-accounting-uk/diya-gl/dist/app/lib/workbook-layouts.js";
import { notReadReason, openingBalancesText, refusalDetails } from "../public/lib/later-format.js";
import { askWhichCopy, secondCopyQuestionOf } from "../public/lib/second-copy-question.js";

const older = (product, yearEnd) => new OlderPackageError({ product, id: "older" }, yearEnd);

afterEach(() => vi.unstubAllGlobals());

describe("a file that is not read", () => {
  const TEXTS = [
    [
      "an older package, on a company's form",
      () => notReadReason(older("ltd", "2023-10-31"), "company"),
      "This is one of our older packages: Company, year to 31 October 2023. Your file is fine. We do not read this one yet. Send the zip to support@diyaccounting.co.uk and we will tell you when we do. Or type your figures in the form.",
    ],
    [
      "an older package with no year, on a form that takes no typed figure",
      () => notReadReason(older("se", null), "vat"),
      "This is one of our older packages: Self Employed. Your file is fine. We do not read this one yet. Send the zip to support@diyaccounting.co.uk and we will tell you when we do.",
    ],
    [
      "a workbook with a password",
      () => notReadReason(new UnreadableWorkbookError("Sales.xlsx")),
      "“Sales.xlsx” does not open. It has a password, or it is damaged. Open it in your spreadsheet program, take the password off, save it, and load the zip again.",
    ],
    [
      "a file under another name",
      () => notReadReason(new RenamedFilesError([{ file: "Sales.xlsx", names: ["Sales 2026.xlsx"] }])),
      "Sales.xlsx is not in this zip, and “Sales 2026.xlsx” is there in its place. Give it the name Sales.xlsx, put all the workbooks in one zip, and load it again.",
    ],
    [
      "a file under two other names",
      () => notReadReason(new RenamedFilesError([{ file: "Sales.xlsx", names: ["a.xlsx", "b.xlsx"] }])),
      "Sales.xlsx is not in this zip, and these are there in its place: “a.xlsx”, “b.xlsx”. Give the right one the name Sales.xlsx, put all the workbooks in one zip, and load it again.",
    ],
    [
      "a DIYA-GL book with a fault",
      () => notReadReason(new InvalidDiyaGlBookError(["the fault"])),
      "This DIYA-GL book is not in the form that we read. Open an earlier copy of it, or send it to support@diyaccounting.co.uk.",
    ],
    [
      "an .xls file",
      () => notReadReason(new XlsBookSourceError("old.xls")),
      "This file is in the older .xls format. Open it in Excel or LibreOffice and save it as .xlsx.",
    ],
    [
      "a book that needs what the page does not know",
      () =>
        notReadReason(
          new UnknownNeedError([
            { name: "a", words: "a tax rate for each member" },
            { name: "b", words: "stock by weight" },
          ]),
        ),
      "These records use something that this page cannot work out yet: a tax rate for each member, stock by weight. Reload the page. Your records are not changed.",
    ],
  ];
  test.each(TEXTS)("%s says what to do", (_what, say, words) => {
    expect(say()).toBe(words);
  });

  test.each(TEXTS)("%s is said in the reader's language", (_what, say) => {
    vi.stubGlobal("siteText", (id) => `[${id}]`);
    expect(say()).toMatch(/^(\[books\.[a-z-]+\] ?)+$/);
  });

  test.each([
    [0.3, 100.3, 100, "30p out: assets less debts come to £100.30, and share capital and reserves to £100.00."],
    [-12.5, 0, 12.5, "£12.50 out: assets less debts come to £0.00, and share capital and reserves to £12.50."],
  ])("says by how much the opening balances are out: %s", (difference, assetsLessDebts, capitalAndReserves, words) => {
    expect(openingBalancesText({ difference, assetsLessDebts, capitalAndReserves })).toContain(`Your opening balances are ${words}`);
  });

  test("the list behind Details has ten lines at the most, and the package's own English is marked", () => {
    const faults = Array.from({ length: 14 }, (_, index) => `fault ${index}`);
    const details = refusalDetails(new InvalidDiyaGlBookError(faults));
    expect(details).toHaveLength(10);
    expect(details[0]).toEqual({ text: "fault 0", lang: "en" });
    expect(details.at(-1)).toEqual({ text: "and 5 more" });
    expect(refusalDetails(new InvalidDiyaGlBookError(["one fault"]))).toEqual([{ text: "one fault", lang: "en" }]);
    const two = ["Sales.xlsx", "Purchases.xlsx"].map((file) => ({ file, names: [`my ${file}`] }));
    expect(refusalDetails(new RenamedFilesError(two)).map(({ text }) => text)).toEqual([
      "“my Sales.xlsx” must have the name Sales.xlsx",
      "“my Purchases.xlsx” must have the name Purchases.xlsx",
    ]);
    expect(refusalDetails(new Error("no list"))).toEqual([]);
  });
});

describe("a zip with a workbook twice", () => {
  let line;
  let answers;
  beforeEach(() => {
    document.body.innerHTML = `<div id="line"></div>`;
    line = document.getElementById("line");
    answers = [];
  });
  const ask = (error, more = {}) => askWhichCopy(line, { ...secondCopyQuestionOf(error), ...more }, (given) => answers.push(given));
  const choices = () => [...line.querySelectorAll("label")].map((label) => label.textContent.trim());
  const pick = (index) => {
    line.querySelectorAll("input")[index].checked = true;
    line.querySelector("button").click();
  };
  const copy = (name, more = {}) => ({
    name,
    saved: "2026-04-02",
    entries: { count: 2, total: 30.5 },
    problem: null,
    readBy: null,
    ...more,
  });

  test("says when the accounts read some months from each, and keeps the answers before", () => {
    const shared = new SecondCopyError(
      "This zip has two copies of Sales.xlsx, and the accounts read some months from each. Put the entries of both in one file, or choose the one to read.",
      [copy("Sales.xlsx", { readBy: "Apr to Dec" }), copy("Sales(1).xlsx", { readBy: "Jan and Mar", entries: { count: 1, total: 5 } })],
      ["2026/"],
    );
    ask(shared);
    expect(line.querySelector("#recordsQuestionIntro").textContent).toBe(
      "This zip has 2 copies of Sales.xlsx, and the accounts read some months from each. Put the entries of both in one file and load the zip again, or choose the one to read.",
    );
    expect(choices()).toEqual([
      "“Sales.xlsx”, last saved 2 April 2026, 2 entries that come to £30.50, the accounts read Apr to Dec from it",
      "“Sales(1).xlsx”, last saved 2 April 2026, 1 entry that comes to £5.00, the accounts read Jan and Mar from it",
    ]);
    expect(line.querySelector("input:checked")).toBeNull();
    pick(0);
    expect(answers[0].use).toEqual(["2026/", "Sales.xlsx"]);
  });

  test("names a copy that cannot be used and does not offer it, and says why an answer was not used", () => {
    const error = new SecondCopyError(
      "This zip has two copies of Sales.xlsx. Which one is right?",
      [
        copy("Sales.xlsx"),
        copy("Sales(1).xlsx", { saved: null, entries: null, problem: "does not open, because it has a password or is damaged" }),
        copy("Sales(2).xlsx", { entries: null, problem: "is in another layout, which cannot be read with this package" }),
      ],
      [],
    );
    ask(error, { problem: "the reason" });
    expect(choices()).toHaveLength(1);
    expect(line.textContent).toContain("“Sales(1).xlsx” cannot be used: it does not open, because it has a password or is damaged.");
    expect(line.textContent).toContain("“Sales(2).xlsx” cannot be used: it is in another layout, which does not go with this package.");
    expect(line.querySelector("[role=alert]").textContent).toBe("the reason");
  });

  test("says what to do where no copy can be used, and asks nothing", () => {
    const damaged = { saved: null, entries: null, problem: "does not open, because it has a password or is damaged" };
    const copies = [copy("Sales.xlsx", damaged), copy("Sales(1).xlsx", damaged)];
    ask(new SecondCopyError("This zip has two copies of Sales.xlsx. Which one is right?", copies, []), { problem: "the reason" });
    expect([...line.querySelectorAll("p")].map(({ textContent }) => textContent)).toEqual([
      "This zip has 2 copies of Sales.xlsx.",
      "“Sales.xlsx” cannot be used: it does not open, because it has a password or is damaged.",
      "“Sales(1).xlsx” cannot be used: it does not open, because it has a password or is damaged.",
      "Put a copy that can be read in the zip, and load it again.",
    ]);
    expect(line.querySelector("fieldset, button")).toBeNull();
  });

  test("two whole packages, several single workbooks and a workbook outside the package each have their words", () => {
    const question = (message, copies) => {
      ask(new SecondCopyError(message, copies, []));
      return [line.querySelector("#recordsQuestionIntro").textContent, line.querySelector("legend").textContent, choices()[0]];
    };
    const two = [copy("2025/"), copy("2026/")];
    expect(question("This zip has two packages, each in a folder. Which one is right?", two)[0]).toBe(
      "This zip has 2 packages, each in a folder.",
    );
    expect(question("This zip has two of our workbooks. Which one is right?", two)[0]).toBe("This zip has 2 of our workbooks.");
    expect(
      question(
        'The accounts read figures from "Extra.xlsx", which is no file of the package. Put its entries in a file of the package, or read the package without it.',
        [{ name: "without Extra.xlsx" }],
      ),
    ).toEqual([
      "The accounts read figures from “Extra.xlsx”, which is no file of the package. Put its entries in a file of the package and load the zip again, or read the package without it.",
      "How do you want to go on?",
      "Read the package without it",
    ]);
    pick(0);
    expect(answers[0].use).toEqual(["without Extra.xlsx"]);
  });

  test("never has more than ten lines", () => {
    const many = Array.from({ length: 14 }, (_, index) => copy(`${index}.xlsx`));
    ask(new SecondCopyError("This zip has 14 of our workbooks. Which one is right?", many, []));
    expect([...line.querySelectorAll("p, legend, label")].filter(({ textContent }) => textContent)).toHaveLength(10);
    expect(line.textContent).toContain("7 more are in the zip.");
  });

  test("an ordinary error asks nothing", () => {
    expect(secondCopyQuestionOf(new Error("another"))).toBeNull();
  });
});
