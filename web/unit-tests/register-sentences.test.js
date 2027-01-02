// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/register-sentences.test.js
// Every code that the diya-gl package can give for a book built from the register has its sentence, in English and in
// Welsh, and the page's own module says it as the spreadsheets site's script does, which the download page runs.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, test } from "vitest";
import { REGISTER_DIFFERENCE_CODES, REGISTER_ERROR_CODES } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-register-book.js";
import { registerDifferenceWords } from "@diy-accounting-uk/diya-gl/dist/app/lib/register-difference-words.js";
import { ACCOUNTS_DIFFERENCE_CODES } from "@diy-accounting-uk/diya-gl/dist/app/lib/ixbrl-summary-book.js";
import { IXBRL_ERROR_CODES } from "@diy-accounting-uk/diya-gl/dist/app/lib/ixbrl-reader.js";
import { SPREADSHEETS_SCRIPTS_DIR, loadCatalogue } from "../../scripts/build-welsh-pages.mjs";
import { differenceSentence, refusalSentence, unreadableSentence } from "../public/lib/register-sentences.js";

const HOLDING = { shareClass: "ORDINARY B", holder: "Rowan Pike", shares: "40", places: 17 };
const TWO_AMOUNTS = { year: "prior-year", bookAmount: 8200, fileAmount: 8100.5 };
const STATED = { year: "current-year", stated: 900, worked: 800, lines: 850 };
const TYPED = { text: "1/2/26", format: "ixt:num-dot-decimal" };

// The values of each code, one set for each of its sentences.
const DIFFERENCES = {
  "capital": [{ filed: 1000, stated: 2500 }],
  "capital-currency": [{ currency: "EUR" }],
  "first-period": [{ issued: null }, { issued: 1000 }],
  "holding-left-out": [
    { ...HOLDING, reason: "class" },
    { ...HOLDING, shares: "1", reason: "class" },
    { ...HOLDING, reason: "not-whole" },
    { ...HOLDING, holder: null, reason: "no-holder" },
    { ...HOLDING, shareClass: null, shares: null, reason: "places" },
  ],
  "no-figures": [{ date: "2026-03-31" }],
  "no-members": ["no-capital", "not-looked-up"].flatMap((reason) => [true, false].map((hasPackage) => ({ reason, hasPackage }))),
  "officers-left-out": [
    { places: 7, officers: [{ name: "Rowan Pike", role: "llp-member", reason: "role" }] },
    {
      places: 7,
      officers: [
        { name: "Rowan Pike", role: "llp-member", reason: "role" },
        { name: "Priya Haldane", role: "director", reason: "places" },
        { name: "Alex Moss", role: "", reason: "role" },
      ],
    },
  ],
  "period": [{ start: "2025-04-01", end: "2026-03-31" }],
  "periods-between": ["2025-03-31", null].map((accountsEnd) => ({
    end: "2027-03-31",
    nextEnd: "2026-03-31",
    from: "2025-04-01",
    to: "2026-03-31",
    accountsEnd,
  })),
  "share-classes": [
    { count: 2, carried: "every-class" },
    { count: 3, carried: "largest-class" },
  ],
  "shareholders-date": [{ date: "2026-03-31" }, { date: null }],
  "shareholdings-total": [{ shareClass: "ORDINARY", held: 90, stated: 100 }],
  "corporation-tax-owed": [TWO_AMOUNTS],
  "corporation-tax-worked": [TWO_AMOUNTS],
  "depreciation": [{ year: "current-year", amount: 1250 }],
  "disposal": [{ year: "current-year", amount: 1250 }],
  "fixed-assets-fall": [{ year: "prior-year", amount: 1250 }],
  "fixed-assets-opening": [{ year: "prior-year", noteValue: 900, balanceSheetValue: 1000, gap: 100 }],
  "net-assets": [TWO_AMOUNTS],
  "profit-and-loss": [TWO_AMOUNTS],
  "profit-before-tax": [TWO_AMOUNTS],
  "stocks": [{ year: "prior-year", change: 40, movement: 50 }],
};

const REFUSALS = {
  "accounts-of-other-company": [{ filedNumber: "00000002", companyNumber: "00000001" }],
  "accounts-period-end": [{ filedEnd: "2025-06-30", start: "2025-04-01", expectedEnd: "2025-03-31" }],
  "company-name-missing": [{}],
  "company-number-format": [{ companyNumber: "12" }],
  "company-number-missing": [{}],
  "period-end-before-register": [{ periodEnd: "2025-03-31", nextEnd: "2026-03-31" }],
  "period-end-format": [{ periodEnd: "March" }],
  "period-end-missing": [{}],
  "period-reversed": [{ start: "2026-04-01", end: "2026-03-31" }],
  "period-start-missing": [{}],
  "profile-missing": [{}],
  "tax-rates-not-loaded": [{ end: "2026-03-31" }],
  "tax-year-missing": [{ end: "2031-03-31" }],
};

const UNREADABLE = {
  "accounts-alone": [{}],
  "balance-capital-and-reserves": [STATED],
  "balance-net-assets": [STATED],
  "capital-and-reserves-lines": [STATED],
  "companies-differ": [{ numbers: ["00000001", "00000002"] }],
  "context-incomplete": [{ id: "cy" }],
  "contexts-differ": [{ id: "cy" }],
  "creditors-lines": [STATED],
  "creditors-no-maturity": [{ year: "current-year", amount: 500 }],
  "current-assets-lines": [STATED],
  "date-format": [TYPED],
  "dormant": [{}],
  "fact-context-missing": [{ fact: "Equity", context: "cy" }],
  "fact-currency": [{ fact: "Equity", unit: "EUR" }],
  "fact-stated-twice": [{ fact: "Equity", first: 1, second: 2 }],
  "fact-unit-missing": [{ fact: "Equity", unit: "pounds" }],
  "format-unknown": [{ format: "ixt:other" }],
  "format-unregistered": [{ format: "x:other" }],
  "instance-in-set": [{ name: "a.xml" }, { name: null }],
  "languages-companies-differ": [{}],
  "languages-figures-differ": [{ fact: "Equity" }],
  "languages-periods-differ": [{}],
  "net-assets-and-capital-differ": [{ year: "prior-year", netAssets: 1, capitalAndReserves: 2 }],
  "net-current-assets": [STATED],
  "no-balance-sheet": [{}],
  "no-default-target": [{ targets: ["a", "b"] }],
  "no-file": [{}],
  "no-period": [{}],
  "no-prior-year-balance-sheet": [{}],
  "not-dormant": [{}],
  "not-ixbrl": [{ name: "a.html" }, { name: null }],
  "number-format": [TYPED],
  "other-company": [{ companyNumber: "00000002", expectedNumber: "00000001" }],
  "other-period-end": [{ end: "2025-03-31", expectedEnd: "2026-03-31" }],
  "other-period-start": [{ start: "2025-03-31", expectedStart: "2025-04-01" }],
  "other-regime": [
    { regime: "small", expectedRegime: "micro" },
    { regime: "micro", expectedRegime: "small" },
  ],
  "prefix-undeclared": ["format", "member", "measure", "concept"].map((kind) => ({ kind, text: "x:y" })),
  "profit-and-loss-one-year": [{}],
  "profit-lines": ["gross-profit", "operating-profit", "profit-before-tax", "profit-for-year"].map((line) => ({ ...STATED, line })),
  "set-contexts-elsewhere": [{}],
  "set-fact-continues": [{}],
  "suite-date": [
    { date: "2022-01-01", readDate: "2026-01-01" },
    { date: null, readDate: "2026-01-01" },
  ],
  "suite-not-read": [{ suite: "IFRS" }],
  "suites-differ": [{ suites: ["FRS-102", "FRS-105"] }],
  "tax-tables-missing": [{ end: "2031-03-31" }],
  "total-assets-less-current-liabilities": [STATED],
  "units-differ": [{ id: "GBP" }],
  "xml-malformed": [{}],
  "zip-folder-of-several": [{ directory: "reports" }],
  "zip-folder-unknown": [{}],
  "zip-no-own-accounts": [{}],
};

const WELSH = loadCatalogue().strings;
const filled = (text, values) =>
  text.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
const inWelsh = (id, english, values) => filled(WELSH[id].cy, values);

// A function or a table of the spreadsheets site's script, in a page whose text is in the given language.
function fromSite(name, siteText) {
  const page = vm.createContext({ siteText });
  page.globalThis = page;
  vm.runInContext(fs.readFileSync(path.join(SPREADSHEETS_SCRIPTS_DIR, "company-register.js"), "utf8"), page);
  return vm.runInContext(name, page);
}

afterEach(() => {
  delete globalThis.siteText;
  delete globalThis.siteLanguage;
});

describe.each([
  ["differences", [...REGISTER_DIFFERENCE_CODES, ...ACCOUNTS_DIFFERENCE_CODES], DIFFERENCES, differenceSentence, "differenceWords"],
  ["refusals", REGISTER_ERROR_CODES, REFUSALS, refusalSentence, "refusalWords"],
  ["accounts that cannot be read", IXBRL_ERROR_CODES, UNREADABLE, unreadableSentence, "unreadableWords"],
])("the sentences of the %s", (_, codes, values, sentence, siteName) => {
  test("the values here are those of every code that the package gives", () => {
    expect(Object.keys(values).sort()).toEqual([...codes].sort());
  });

  test.each(codes)("%s has one in each language, with its values in it", (code) => {
    for (const language of ["en", "cy"]) {
      const text = language === "cy" ? inWelsh : (id, english, given) => filled(english, given);
      globalThis.siteText = text;
      globalThis.siteLanguage = { chrome: () => language };
      const ofSite = fromSite(siteName, text);
      const own = values[code].map((given) => sentence({ code, values: given }));
      const site = values[code].map((given) => ofSite({ code, values: given }));
      expect(own, `${language}: one wording on both sites`).toEqual(site);
      for (const words of own) {
        expect(words, language).toMatch(/\.$/);
        expect(words, language).not.toMatch(/[{}]|undefined|null|NaN|Invalid|\[object|\d{4}-\d{2}-\d{2}/);
        if (code.includes("-")) expect(words, language).not.toContain(code);
      }
      expect(new Set(own).size, "each set of values has its own sentence").toBe(own.length);
    }
  });
});

describe("the words of a sentence", () => {
  test("each role that Companies House gives has the same words on both sites", () => {
    for (const text of [(id, english, given) => filled(english, given), inWelsh]) {
      globalThis.siteText = text;
      const roles = Object.keys(fromSite("OFFICER_ROLES", text));
      expect(roles.length).toBeGreaterThan(0);
      for (const role of roles) {
        const officers = { code: "officers-left-out", values: { places: 7, officers: [{ name: "Rowan Pike", role, reason: "role" }] } };
        expect(differenceSentence(officers), role).toBe(fromSite("differenceWords", text)(officers));
        if (role.includes("-")) expect(differenceSentence(officers)).not.toContain(role);
      }
    }
  });

  test("a date and a role are in the reader's language", () => {
    const officers = { code: "officers-left-out", values: DIFFERENCES["officers-left-out"][1] };
    const between = { code: "no-figures", values: { date: "2026-03-31" } };
    expect(differenceSentence(officers)).toBe(
      "The book leaves out 3 officers: Rowan Pike (member of a limited liability partnership) holds a role the book does not carry; Priya Haldane (director) is past the 7 places of the officers sheet; Alex Moss (no role) holds a role the book does not carry.",
    );
    expect(differenceSentence(between)).toContain("accounts to 31 March 2026,");
    globalThis.siteText = inWelsh;
    globalThis.siteLanguage = { chrome: () => "cy" };
    expect(differenceSentence(officers)).toContain("Rowan Pike (aelod o bartneriaeth atebolrwydd cyfyngedig)");
    expect(differenceSentence(between)).toContain("31 Mawrth 2026");
  });

  test("a book for a later year says which accounts its opening balances are from, or that it has none", () => {
    const [carried, none] = DIFFERENCES["periods-between"].map((values) => differenceSentence({ code: "periods-between", values }));
    expect(carried).toContain("those of the accounts to 31 March 2025, the last on the register");
    expect(none).toContain("no accounts from 1 April 2025 to 31 March 2026, so type the opening balances at 31 March 2026.");
  });

  test("an amount has its pound sign, a comma in its thousands, and its pence only when it has some", () => {
    expect(differenceSentence({ code: "capital", values: { filed: 1000, stated: 2500.5 } })).toContain(
      "show £1,000 called up share capital and the statement of capital £2,500.50.",
    );
    expect(differenceSentence({ code: "net-assets", values: TWO_AMOUNTS })).toBe(
      "Prior year: the book's net assets are £8,200 and the file's £8,100.50.",
    );
  });

  test("an amount below zero has its minus before the pound sign", () => {
    const sentence = differenceSentence({ code: "net-assets", values: { ...TWO_AMOUNTS, bookAmount: -10.5, fileAmount: -1000 } });
    expect(sentence).toBe("Prior year: the book's net assets are -£10.50 and the file's -£1,000.");
  });

  test("the English of each difference is the package's own, which its assistant's tool gives", () => {
    for (const [code, sets] of Object.entries(DIFFERENCES))
      for (const values of sets) expect(differenceSentence({ code, values }), code).toBe(registerDifferenceWords({ code, values }));
  });

  test("a count of one has its own words", () => {
    const [one] = DIFFERENCES["officers-left-out"];
    expect(differenceSentence({ code: "officers-left-out", values: one })).toMatch(/^The book leaves out 1 officer: Rowan Pike/);
    const holding = { ...HOLDING, shares: "1", reason: "class" };
    expect(differenceSentence({ code: "holding-left-out", values: holding })).toContain("ORDINARY B, Rowan Pike, 1 share, in a class");
  });

  test("a code with no sentence is an error, and its name is no sentence for a person", () => {
    expect(() => differenceSentence({ code: "new-code", values: {} })).toThrow("new-code");
    expect(() => refusalSentence({ code: "constructor", values: {} })).toThrow("constructor");
  });
});
