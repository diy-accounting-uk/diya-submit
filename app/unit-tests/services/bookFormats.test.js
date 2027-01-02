// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/services/bookFormats.test.js
// A DIYA-GL book in each format, through each filing's figures, and then with each field taken out in turn.

import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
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
import * as bundle from "../../../web/public/lib/books-bundle.js";
import { cisDeductionsFromLines } from "../../../web/public/lib/cis-from-book.js";

const LIST = JSON.parse(readFileSync("app/data/book-fields.json", "utf8"));
const QUARTER = { periodStartDate: "2025-04-06", periodEndDate: "2025-07-05" };
const ONE_YEAR = { taxYear: "2025-26" };

const accountsFigures = ({ notes, derivation, ...accounts }) => accounts;

const vat = async (book, lines) => (await bundle.deriveVatReturn(book, lines, { periodEnd: "2025-06-30" })).boxes;
const FIGURES = {
  "company": {
    "vat-return": vat,
    "micro-entity-accounts": async (book, lines) => accountsFigures(await bundle.microEntityAccountsFromBook(book, lines)),
    "small-company-accounts": async (book, lines) => accountsFigures(await bundle.smallCompanyAccountsFromBook(book, lines)),
    "company-tax-return": async (book, lines) => {
      const { figures, accounts } = await bundle.companyFormFiguresFromBook(book, lines);
      return { figures, accounts: accountsFigures(accounts) };
    },
  },
  "sole-trader": {
    "vat-return": vat,
    "itsa-quarterly-update": async (book, lines) =>
      (await bundle.deriveItsaQuarterlyUpdate(book, lines, {})).periods.map(({ periodIncome, periodExpenses }) => ({
        periodIncome,
        periodExpenses,
      })),
    "itsa-annual-submission": async (book, lines) => {
      const { adjustments, allowances } = await bundle.deriveItsaAnnualSubmission(book, lines, {});
      return { adjustments, allowances };
    },
    "itsa-adjustments": bundle.selfEmploymentAdjustmentsFromBook,
    "itsa-cis-deductions": (_book, lines) => cisDeductionsFromLines(lines, ONE_YEAR.taxYear).map(({ periodData }) => periodData),
    "uk-property": async (book, lines) => {
      const { income, expenses } = await bundle.deriveUkPropertyPeriod(book, lines, QUARTER);
      const { adjustments, allowances } = await bundle.deriveUkPropertyAnnual(book, lines, ONE_YEAR);
      return { income, expenses, adjustments, allowances };
    },
    "foreign-property": async (book, lines) => (await bundle.deriveForeignPropertyPeriod(book, lines, { ...ONE_YEAR, ...QUARTER })).entries,
  },
};

const REFUSED = "refused: ";

/** Each filing's figures, or the words of its refusal. */
async function figuresOf(kind, document) {
  const { book, lines } = await bundle.readBookSource(bytesOfBook(document), "book.json");
  const figures = {};
  for (const [filing, derive] of Object.entries(FIGURES[kind])) {
    try {
      figures[filing] = await derive(book, lines);
    } catch (error) {
      figures[filing] = REFUSED + error.message;
    }
  }
  return figures;
}

// Takes a field out at each place that has it, and answers how many it took.
function takeOut(value, [step, ...rest]) {
  if (value === undefined || value === null) return 0;
  if (step.endsWith("[]")) return (value[step.slice(0, -2)] ?? []).reduce((count, item) => count + takeOut(item, rest), 0);
  if (step === "*") return Object.values(value).reduce((count, item) => count + takeOut(item, rest), 0);
  if (rest.length > 0) return takeOut(value[step], rest);
  return delete value[step] && 1;
}

const has = (value, [step, ...rest]) => {
  if (value === undefined || value === null) return false;
  if (step.endsWith("[]")) return (value[step.slice(0, -2)] ?? []).some((item) => has(item, rest));
  if (step === "*") return Object.values(value).some((item) => has(item, rest));
  return rest.length > 0 ? has(value[step], rest) : step in value;
};

// A journal line says its side and the entry it belongs to, so that its entry balances. Other lines need neither.
const ASKED_OF_A_JOURNAL = ["lines[].debitCreditCode", "lines[].documentReference"];

/** The book without a field, or null when it has none. */
function without(document, field) {
  const { book, lines, ...rest } = structuredClone(document);
  const kept = ASKED_OF_A_JOURNAL.includes(field) ? lines.filter(({ sourceJournalID }) => sourceJournalID === "journal") : [];
  const whole = { ...book, lines: lines.filter((line) => !kept.includes(line)) };
  const steps = field.split(".");
  if (!has(whole, steps)) return null;
  takeOut(whole, steps);
  const { lines: left, ...bookLeft } = whole;
  return { ...rest, book: bookLeft, lines: [...left, ...kept] };
}

const ACCOUNTS = ["micro-entity-accounts", "small-company-accounts", "company-tax-return"];
const SMALL = ["small-company-accounts", "company-tax-return"];

// The filings whose figures change when a book has no such field. A field that is not here changes none.
const CHANGED_BY = {
  "company": {
    "entityInformation.organizationDescription": SMALL,
    "entityInformation.diya-gl:companyNumber": ACCOUNTS,
    "directors": ACCOUNTS,
    "employees": ACCOUNTS,
    "diya-gl:priorYear": ACCOUNTS,
    "diya-gl:priorYear.averageEmployees": ACCOUNTS,
    "diya-gl:priorYear.profitAndLoss": ACCOUNTS,
    "charges": SMALL,
    "charges[].description": SMALL,
    "charges[].holder": SMALL,
    "dividends": ACCOUNTS,
    "fixedAssets": ACCOUNTS,
    "entityInformation.diya-gl:vatRegistered": ACCOUNTS,
    "lines[].debitCreditCode": ACCOUNTS,
    "lines[].diya-gl:bankAccountID": ACCOUNTS,
    "lines[].diya-gl:employerNI": ACCOUNTS,
    "lines[].diya-gl:employeeNI": SMALL,
    "lines[].diya-gl:incomeTax": SMALL,
  },
  "sole-trader": {
    "accounts.sales.*.diya-gl:ukPropertyField": ["uk-property"],
    "accounts.purchases.*.diya-gl:ukPropertyField": ["uk-property"],
    "accounts.sales.*.diya-gl:foreignPropertyField": ["foreign-property"],
    "accounts.purchases.*.diya-gl:foreignPropertyField": ["foreign-property"],
    "entityInformation.diya-gl:vatRegistered": ["itsa-quarterly-update"],
    "lines[].diya-gl:cisDeduction": ["itsa-cis-deductions"],
  },
};

const NOT_VAT_REGISTERED = { "vat-return": /does not declare .* VAT registered/ };
const NOT_BALANCED = /The published balance sheet does not balance/;
// The filings that say what the book needs, in place of figures.
const REFUSED_WITHOUT = {
  "company": {
    "entityInformation.diya-gl:vatRegistered": NOT_VAT_REGISTERED,
    "lines[].diya-gl:bankCode": Object.fromEntries(ACCOUNTS.map((filing) => [filing, NOT_BALANCED])),
  },
  "sole-trader": {
    "entityInformation.diya-gl:vatRegistered": NOT_VAT_REGISTERED,
    "lines[].diya-gl:propertyRef": { "foreign-property": /foreign property entries name no property/ },
  },
};

// The one field whose absence refuses the book itself: entries that name a property of a list that is not there.
const BOOK_REFUSED_WITHOUT = { "diya-gl:properties": /does not match any diya-gl:properties/ };

const CASES = BOOK_FORMATS.flatMap((format) => Object.keys(FIGURES).map((kind) => [format, kind]));

describe.each(CASES)("a %s book of a %s", (format, kind) => {
  const document = bookInFormat(format, kind);
  const isBeforePriorYearAndProperties = ["diya-gl/2", "diya-gl/3"].includes(format);

  test("gives each filing its figures", async () => {
    const figures = await figuresOf(kind, document);
    if (kind === "company") {
      expect(figures["vat-return"]).toMatchObject({ box1: 2000, box4: 400, box5: 1600, box6: 10000, box7: 2000 });
      expect(figures["micro-entity-accounts"]).toMatchObject({
        companyNumber: "00000007",
        directorName: "Rowan Ashby",
        averageNumberOfEmployees: 2,
        balanceSheet: { currentYear: { currentAssets: 45800, calledUpShareCapital: 100, capitalAndReserves: 27717 } },
      });
      expect(figures["micro-entity-accounts"].priorAverageNumberOfEmployees).toBe(isBeforePriorYearAndProperties ? undefined : 3);
      expect(figures["small-company-accounts"]).toMatchObject({
        averageNumberOfEmployees: 2,
        securedDebts: [{ line: "creditorsAfterOneYear", amount: 5000 }],
        dividends: { declared: 1000 },
        profitAndLoss: { currentYear: { turnover: 30000, operatingProfit: 22105 } },
      });
      expect(figures["company-tax-return"]).toMatchObject({
        figures: { profitAndLoss: { current: { turnover: 30000 } } },
        accounts: { averageNumberOfEmployees: 2, principalActivity: "Sign making" },
      });
      return;
    }
    expect(figures["vat-return"]).toMatchObject({ box1: 1000, box4: 200, box5: 800 });
    expect(figures["itsa-quarterly-update"][0]).toMatchObject({ periodIncome: { turnover: 5000 }, periodExpenses: { costOfGoods: 1000 } });
    expect(figures["itsa-adjustments"]).toMatchObject({ expenses: { adminCosts: 50 } });
    expect(figures["itsa-annual-submission"]).toBeInstanceOf(Object);
    expect(figures["itsa-cis-deductions"]).toMatchObject([[{ deductionAmount: 400 }]]);
    expect(figures["uk-property"]).toEqual({
      income: { periodAmount: 900 },
      expenses: { repairsAndMaintenance: 150 },
      adjustments: { balancingCharge: 80 },
      allowances: { annualInvestmentAllowance: 700 },
    });
    expect(figures["foreign-property"]).toEqual(
      isBeforePriorYearAndProperties
        ? []
        : [{ countryCode: "FRA", income: { rentIncome: { rentAmount: 500 } }, expenses: { repairsAndMaintenance: 60 } }],
    );
  });

  test("gives the same figures without a field, changes them, or says what it needs", async () => {
    const whole = await figuresOf(kind, document);
    const listed = new Set(LIST.fields.map(({ field }) => field));
    const optional = [
      ...LIST.fields.filter(({ required }) => !required).map(({ field }) => field),
      ...Object.keys(document.book).filter((table) => !listed.has(table)),
    ];
    const tried = [];
    for (const field of optional) {
      const less = without(document, field);
      // The mark of the format says how to read the rest of the book.
      if (!less || (field === "documentInfo.diya-gl:formatVersion" && format !== "diya-gl/3")) continue;
      tried.push(field);
      if (BOOK_REFUSED_WITHOUT[field]) {
        const refusal = await figuresOf(kind, less).catch((error) => error);
        expect([refusal.message, ...refusal.details].join("\n"), field).toMatch(BOOK_REFUSED_WITHOUT[field]);
        continue;
      }
      const figures = await figuresOf(kind, less);
      const refusals = REFUSED_WITHOUT[kind][field] ?? {};
      for (const filing of Object.keys(figures)) {
        const label = `${filing} without ${field}`;
        if (refusals[filing]) expect(figures[filing], label).toMatch(refusals[filing]);
        else if (CHANGED_BY[kind][field]?.includes(filing)) {
          expect(JSON.stringify(figures[filing]), label).not.toContain(REFUSED);
          expect(figures[filing], label).not.toEqual(whole[filing]);
        } else expect(figures[filing], label).toEqual(whole[filing]);
      }
    }
    expect(tried.length).toBeGreaterThan(20);
  });

  test("gives no figures without a field that the list calls required", async () => {
    const figuresWithout = [];
    for (const { field, filings } of LIST.fields.filter(({ required }) => required)) {
      const less = without(document, field);
      if (!less) continue;
      const figures = await figuresOf(kind, less).catch(() => ({}));
      for (const filing of filings)
        if (filing in figures && !String(figures[filing]).startsWith(REFUSED)) figuresWithout.push(`${filing} without ${field}`);
    }
    expect(figuresWithout).toEqual([]);
  });
});

// These two are of the lines alone, and no engine works them out: the card of their forms stops such a book before them.
const FROM_LINES_ALONE = ["itsa-adjustments", "itsa-cis-deductions"];

describe.each(CASES)("a %s book of a %s that has what the engine does not know", (format, kind) => {
  const document = bookInFormat(format, kind);

  test("gives each filing the same figures with unknown fields, and is written with them", async () => {
    const later = withUnknownFields(document);
    expect(await figuresOf(kind, later)).toEqual(await figuresOf(kind, document));
    const { book, lines, unknown } = await bundle.readBookSource(bytesOfBook(later), "book.json");
    expect(unknown.length).toBeGreaterThanOrEqual(3);
    expect(unknownFieldsOf(JSON.parse(bundle.writeBookJson(book, lines)))).toMatchObject(KEPT_FIELDS);
  });

  test("gives no filing a figure when it states an unknown need, and is written with it", async () => {
    const later = withUnknownNeed(document);
    const figures = await figuresOf(kind, later);
    for (const filing of Object.keys(figures).filter((name) => !FROM_LINES_ALONE.includes(name)))
      expect(figures[filing], filing).toMatch(new RegExp(`^${REFUSED}These records use ${UNKNOWN_NEED}`));
    const { book, lines } = await bundle.readBookSource(bytesOfBook(later), "book.json");
    expect(bundle.figuresHeldBack(book).needs).toEqual([{ name: "memberTaxRates", words: UNKNOWN_NEED }]);
    expect(JSON.parse(bundle.writeBookJson(book, lines)).book.documentInfo["diya-gl:needs"]).toEqual({ memberTaxRates: UNKNOWN_NEED });
  });
});

test.each(BOOK_FORMATS)(
  "a %s payslip with income tax given back moves what it gives from HMRC's creditor to the employee's",
  async (format) => {
    const document = bookInFormat(format, "company");
    const sheetsOf = async (each) => {
      const figures = await figuresOf("company", each);
      return [figures["small-company-accounts"], figures["company-tax-return"].accounts].map(
        ({ balanceSheet }) => balanceSheet.currentYear,
      );
    };
    const before = await sheetsOf(document);
    const after = await sheetsOf(withTaxRefund(document));
    after.forEach((sheet, index) => {
      expect(sheet.taxationSocialSecurity).toBe(before[index].taxationSocialSecurity - 210);
      expect(sheet.tradeCreditors).toBe(before[index].tradeCreditors + 210);
      expect(sheet.capitalAndReserves).toBe(before[index].capitalAndReserves);
    });
  },
);

describe.each(BOOK_FORMATS)("what the %s book of a company leaves for the person to give", (format) => {
  const accountsWithout = async (field) => {
    const figures = await figuresOf("company", without(bookInFormat(format, "company"), field));
    return [figures["micro-entity-accounts"], figures["small-company-accounts"], figures["company-tax-return"].accounts];
  };

  test("the company number, the director and the employees have no value, and no number stands for them", async () => {
    for (const accounts of await accountsWithout("entityInformation.diya-gl:companyNumber")) expect(accounts.companyNumber).toBeNull();
    for (const accounts of await accountsWithout("directors")) expect(accounts.directorName).toBeNull();
    for (const accounts of await accountsWithout("employees")) expect(accounts.averageNumberOfEmployees).toBeUndefined();
  });

  test("an empty list of employees says 0", async () => {
    const document = bookInFormat(format, "company");
    document.book.employees = [];
    const figures = await figuresOf("company", document);
    expect(figures["micro-entity-accounts"].averageNumberOfEmployees).toBe(0);
    expect(figures["small-company-accounts"].averageNumberOfEmployees).toBe(0);
    expect(figures["company-tax-return"].accounts.averageNumberOfEmployees).toBe(0);
  });
});
