// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { describe, expect, test } from "vitest";
import { REGISTER_DIFFERENCE_CODES } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-register-book.js";
import { ACCOUNTS_DIFFERENCE_CODES } from "@diy-accounting-uk/diya-gl/dist/app/lib/ixbrl-summary-book.js";

import { bookDifferenceText } from "../../services/bookDifferences.js";

const PAIR = { year: "current-year", bookAmount: 1710, fileAmount: -1700.5 };
const AMOUNT = { year: "prior-year", amount: 1250 };
const HOLDING = { shareClass: "ORDINARY", holder: "Ann Example", shares: "10", places: 12 };

const SENTENCES = [
  [
    "capital",
    { filed: 1000, stated: 1200.5 },
    "The filed accounts show £1,000.00 called up share capital and the statement of capital £1,200.50. The opening balance takes the filed figure; shares issued or bought back after the year end are a line in the new period.",
  ],
  ["capital-currency", { currency: "EUR" }, "The statement of capital is in EUR, not GBP, so the book carries no members."],
  ["first-period", { issued: null }, "The company has filed no accounts, so the book starts empty."],
  [
    "first-period",
    { issued: 100 },
    "The company has filed no accounts, so the book starts empty. The statement of capital gives £100.00 share capital issued; post it on the incorporation date.",
  ],
  [
    "holding-left-out",
    { ...HOLDING, reason: "class" },
    "The book leaves out a holding: ORDINARY, Ann Example, 10 shares, in a class the book does not carry.",
  ],
  [
    "holding-left-out",
    { ...HOLDING, reason: "not-whole" },
    "The book leaves out a holding: ORDINARY, Ann Example, 10 shares, not a whole number of shares.",
  ],
  [
    "holding-left-out",
    { shareClass: null, holder: null, shares: null, places: 12, reason: "no-holder" },
    "The book leaves out a holding: unnamed class, no holder named, no number of shares, with no holder.",
  ],
  [
    "holding-left-out",
    { ...HOLDING, reason: "places" },
    "The book leaves out a holding: ORDINARY, Ann Example, 10 shares, past the 12 places of the register of members.",
  ],
  [
    "no-figures",
    { date: "2025-03-31" },
    "The register holds accounts to [2025-03-31], but no figures could be read from them. Type the opening balances from the filed accounts.",
  ],
  [
    "no-members",
    { reason: "no-capital", hasPackage: true },
    "There is no statement of capital to give the value of each share, so the book lists no members. Add them to the register of members in the spreadsheet package.",
  ],
  ["no-members", { reason: "not-looked-up", hasPackage: false }, "The shareholders were not looked up, so the book lists no members."],
  [
    "officers-left-out",
    {
      officers: [
        { name: "A", role: "", reason: "role" },
        { name: "B", role: "director", reason: "places" },
      ],
      places: 6,
    },
    "The book leaves out 2 officer(s): A (no role) holds a role the book does not carry; B (director) is past the 6 places of the officers sheet.",
  ],
  [
    "period",
    { start: "2025-01-15", end: "2025-12-31" },
    "The period runs [2025-01-15] to [2025-12-31], which is not twelve whole months. The book file is available; the spreadsheet package is not.",
  ],
  [
    "periods-between",
    { end: "2027-03-31", nextEnd: "2026-03-31" },
    "The book ends [2027-03-31], after the register's next period end [2026-03-31]. The periods between are not on the register, so type the opening balances.",
  ],
  [
    "share-classes",
    { count: 2, carried: "every-class" },
    "The company has 2 share classes and the book states one nominal value, so it holds the members of every class.",
  ],
  [
    "share-classes",
    { count: 3, carried: "largest-class" },
    "The company has 3 share classes and the book states one nominal value, so it holds the members of the class with the largest nominal value.",
  ],
  [
    "shareholders-date",
    { date: "2026-05-01" },
    "The members are stated as at [2026-05-01]; shares issued, bought back or transferred since are not in the book.",
  ],
  [
    "shareholders-date",
    { date: null },
    "The members are stated as at a date the register does not give; shares issued, bought back or transferred since are not in the book.",
  ],
  [
    "shareholdings-total",
    { shareClass: "ORDINARY", held: 90, stated: "100" },
    "The holdings of the ORDINARY shares add up to 90 and the statement of capital gives 100.",
  ],
  ["corporation-tax-owed", PAIR, "Current year: the book owes £1,710 Corporation Tax and the file -£1,700.50."],
  [
    "corporation-tax-worked",
    PAIR,
    "Current year: the book works £1,710 Corporation Tax; the file states -£1,700.50. The accounts filed keep the file's figure.",
  ],
  ["depreciation", AMOUNT, "Prior year: a depreciation charge of £1,250 falls on no asset held at the start of the year."],
  ["disposal", AMOUNT, "Prior year: a disposal of £1,250 net book value at no proceeds is not posted."],
  ["fixed-assets-fall", AMOUNT, "Prior year: fixed assets fall by £1,250 more than the charge and the disposals in the fixed asset note."],
  [
    "fixed-assets-opening",
    { year: "prior-year", noteValue: 900, balanceSheetValue: 1000, gap: -100 },
    "Prior year: the fixed asset note opens at a net book value of £900 and the prior-year balance sheet states fixed assets of £1,000; the opening journal posts the gap of -£100 to the profit and loss account.",
  ],
  ["net-assets", PAIR, "Current year: the book's net assets are £1,710 and the file's -£1,700.50."],
  ["profit-and-loss", PAIR, "Current year: the book's profit and loss account is £1,710 and the file's -£1,700.50."],
  ["profit-before-tax", PAIR, "Current year: the book's profit before tax is £1,710 and the file's -£1,700.50."],
  [
    "stocks",
    { year: "current-year", change: 50, movement: 40 },
    "Current year: the file states a change in stocks of £50 and its balance sheets a stock movement of £40.",
  ],
];

describe("where a DIYA-GL book and its source differ", () => {
  test.each(SENTENCES)("%s %j is a sentence with its dates and amounts", (code, values, sentence) => {
    expect(bookDifferenceText({ code, values }, (isoDate) => `[${isoDate}]`)).toBe(sentence);
  });

  test("each code that the diya-gl package gives has its sentence", () => {
    const worded = new Set(SENTENCES.map(([code]) => code));
    expect([...REGISTER_DIFFERENCE_CODES, ...ACCOUNTS_DIFFERENCE_CODES].filter((code) => !worded.has(code))).toEqual([]);
  });
});
