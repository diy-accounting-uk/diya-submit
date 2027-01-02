// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/writeVideoBooks.test.js

import fs from "node:fs";
import { deriveVatReturn } from "@diy-accounting-uk/diya-gl";
import { ACCOUNT_CODES, chartOfBook, isOnChart } from "@diy-accounting-uk/diya-gl/dist/app/lib/account-codes.js";
import { deriveItsaAnnualSubmission, deriveItsaQuarterlyUpdate } from "@diy-accounting-uk/diya-gl/dist/app/lib/derivations/itsa.js";
import { describe, expect, test } from "vitest";
import { DEFAULT_TRADING_NAME } from "@app/http-simulator/scenarios/business-details.js";
import { videoBooks } from "../../../scripts/write-video-books.js";

const INSTALLED_ENGINE = JSON.parse(fs.readFileSync("node_modules/@diy-accounting-uk/diya-gl/package.json", "utf8")).version;

// The stamp of the engine that wrote the file: a new diya-gl release changes these and nothing a video shows.
const ENGINE_STAMP = [
  "diya-gl:engineVersion",
  "diya-gl:taxDataHash",
  "diya-gl:templateHash",
  "diya-gl:templateScorecard",
  "diya-gl:reconciledCommit",
];

function withoutEngineStamp(text) {
  return JSON.parse(text, (key, value) => (ENGINE_STAMP.includes(key) ? undefined : value));
}

describe("the DIYA-GL books the videos drop", () => {
  const written = videoBooks();

  test.each([
    "brickwork-pro-ltd-vat",
    "brickwork-pro-se-vat",
    "brickwork-pro-se-vat-2026-27",
    "brickwork-pro-income-tax-2026-27",
    "hill-street-builders-2024-25",
    "brickwork-pro-se-vat-2026-27-corrected",
    "brickwork-pro-se-vat-2026-27-year-end",
    "hollis-lettings-2026-27",
    "hollis-lettings-2026-27-corrected",
    "hollis-lettings-2026-27-year-end",
    "marlow-lettings-2025-26",
  ])("%s is what the writer writes, in the current format", (bookName) => {
    const committed = fs.readFileSync(`videos/books/${bookName}.json`, "utf8");
    expect(withoutEngineStamp(committed)).toEqual(withoutEngineStamp(written[bookName]));
  });

  test.each(Object.keys(written))("%s names the installed diya-gl as the engine that wrote it", (bookName) => {
    const { book } = JSON.parse(fs.readFileSync(`videos/books/${bookName}.json`, "utf8"));
    const [version] = book.documentInfo["diya-gl:engineVersion"].split("+");
    expect(version, "run node scripts/write-video-books.js after a diya-gl pin change").toBe(INSTALLED_ENGINE);
  });

  test.each(Object.keys(written))("%s names every account by its code on the book's chart, and declares it", (bookName) => {
    const { book, lines } = JSON.parse(written[bookName]);
    const chart = chartOfBook(book);
    const declared = new Set(Object.values(book.accounts).flatMap((table) => Object.keys(table)));
    for (const { accountMainID } of lines) {
      expect(isOnChart(chart, accountMainID), accountMainID).toBe(true);
      expect(declared, accountMainID).toContain(accountMainID);
    }
  });

  describe.each(Object.keys(written).filter((bookName) => /^(brickwork-pro|hill-street)/.test(bookName)))(
    "%s, a builder's book",
    (bookName) => {
      const { lines } = JSON.parse(written[bookName]);
      const linesOf = (account) => lines.filter(({ accountMainID }) => accountMainID === account);

      test("has sub-contractors' bills under the reverse charge, with a deduction of a fifth of each bill", () => {
        const bills = linesOf("subcontractors").map((line) => [line.amount, line.taxCode, line["diya-gl:cisDeduction"]]);
        expect(bills).toEqual([
          [9000, "RC", 1800],
          [7500, "RC", 1500],
          [7500, "RC", 1500],
          [6000, "RC", 1200],
        ]);
      });

      test("has its own sub-contract sale under the reverse charge, with a deduction of a fifth of it", () => {
        const sales = linesOf("sales-product-a").filter((line) => line["diya-gl:cisDeduction"] !== undefined);
        expect(sales.map((line) => [line.amount, line.taxCode, line["diya-gl:cisDeduction"]])).toEqual([[1500, "RC", 300]]);
      });

      test("pays each month's bills with no VAT for the sub-contractor", () => {
        const paid = (reference) => lines.find(({ documentReference }) => documentReference === reference).amount;
        expect(["BNK-CR-003", "BNK-CR-006", "BNK-CR-009", "BNK-CR-012"].map(paid)).toEqual([9918, 8718, 8718, 7518]);
      });

      test("has exempt insurance, whose whole premium is the cost", () => {
        expect(linesOf("insurance").map(({ amount, taxCode, taxRate }) => [amount, taxCode, taxRate])).toEqual([[2160, "E", 0]]);
      });
    },
  );

  // The corrected book has a bill that was left out when the quarter's VAT was paid.
  test.each(Object.keys(written).filter((bookName) => /^(brickwork-pro|hill-street)/.test(bookName) && !bookName.endsWith("-corrected")))(
    "%s pays HMRC box 5 of each quarter",
    async (bookName) => {
      const { book, lines } = JSON.parse(written[bookName]);
      const firstYear = Number(book.documentInfo.periodCoveredStart.slice(0, 4));
      const boxFive = async (monthAndDay) => (await deriveVatReturn(book, lines, { periodEnd: `${firstYear}-${monthAndDay}` })).boxes.box5;
      const paid = ["BNK-RV-002", "BNK-RV-003", "BNK-RV-004"].map(
        (reference) => lines.find(({ documentReference }) => documentReference === reference).amount,
      );
      expect(paid).toEqual([await boxFive("06-30"), await boxFive("09-30"), await boxFive("12-31")]);
    },
  );

  test.each([
    ["brickwork-pro-ltd-vat", "2025-09-30"],
    ["brickwork-pro-se-vat-2026-27", "2026-09-30"],
  ])("the VAT videos' quarter of %s holds the reverse charge in box 1 and in box 4", async (bookName, periodEnd) => {
    const { book, lines } = JSON.parse(written[bookName]);
    const { boxes } = await deriveVatReturn(book, lines, { periodEnd });
    expect(boxes).toMatchObject({ box1: 7080, box3: 7080, box4: 5364, box5: 1716, box6: 27900, box7: 26820 });
  });

  test("the HMRC Assist video says what its book works out to pay", async () => {
    const { book, lines } = JSON.parse(written["brickwork-pro-se-vat-2026-27"]);
    const { boxes } = await deriveVatReturn(book, lines, { periodEnd: "2026-09-30" });
    const { scenes } = JSON.parse(fs.readFileSync("videos/vat-hmrc-assist.json", "utf8"));
    const said = scenes.flatMap(({ steps }) => steps).find(({ target }) => target === "#submit-handoff-period-date").caption;
    expect(said).toContain(`what you pay: £${boxes.box5.toLocaleString("en-GB")}.`);
  });

  test("the year-end book holds the first quarter as the videos file it", async () => {
    const firstQuarterOf = async (bookName) => {
      const { book, lines } = JSON.parse(written[bookName]);
      return (await deriveItsaQuarterlyUpdate(book, lines, { periodEndDate: "2026-07-05" })).periods;
    };
    const filed = await firstQuarterOf("brickwork-pro-income-tax-2026-27");
    expect(filed[0].periodExpenses).toMatchObject({ costOfGoods: 6825, otherExpenses: 2160 });
    expect(await firstQuarterOf("brickwork-pro-se-vat-2026-27-year-end")).toEqual(filed);
  });

  describe.each([
    "brickwork-pro-se-vat",
    "brickwork-pro-income-tax-2026-27",
    "hill-street-builders-2024-25",
    "brickwork-pro-se-vat-2026-27-corrected",
    "brickwork-pro-se-vat-2026-27-year-end",
  ])("%s, a book of the Income Tax videos", (bookName) => {
    const { book, lines } = JSON.parse(written[bookName]);
    const { periodCoveredStart, periodCoveredEnd } = book.documentInfo;

    test("keeps traditional accounts, because the cash basis has no annual investment allowance for its van", async () => {
      expect(book.entityInformation["diya-gl:basisOfAccounting"]).toBe("accrual");
      const { allowances } = await deriveItsaAnnualSubmission(book, lines);
      expect(allowances.annualInvestmentAllowance).toBe(12000);
    });

    test("covers the tax year, and dates every entry in it", () => {
      expect([periodCoveredStart.slice(5), periodCoveredEnd.slice(5)]).toEqual(["04-06", "04-05"]);
      const outside = lines.filter(({ postingDate }) => postingDate < periodCoveredStart || postingDate > periodCoveredEnd);
      expect(outside).toEqual([]);
    });

    test("buys its asset in the first quarter, so no quarter has depreciation before it", () => {
      const firstQuarterEnd = `${periodCoveredStart.slice(0, 4)}-07-05`;
      const purchase = lines.find((line) => line["diya-gl:assetID"] === "FA-VAN-001");
      expect(book.fixedAssets.map(({ acquiredDate }) => acquiredDate)).toEqual([purchase.postingDate]);
      expect(purchase.postingDate < firstQuarterEnd).toBe(true);
    });

    test("never overdraws its bank account", () => {
      const bank = lines.filter(({ sourceJournalID }) => sourceJournalID === "bank");
      const balances = bank
        .toSorted((a, b) => a.postingDate.localeCompare(b.postingDate))
        .reduce((all, { amount, debitCreditCode }) => [...all, (all.at(-1) ?? 0) + (debitCreditCode === "D" ? amount : -amount)], []);
      expect(Math.min(...balances)).toBeGreaterThanOrEqual(0);
    });
  });

  test("each sale and purchase is in the journal of the table that its chart has the account in", () => {
    for (const text of Object.values(written)) {
      const { book, lines } = JSON.parse(text);
      const tableOf = new Map(ACCOUNT_CODES[chartOfBook(book)].map(({ longCode, chartTable }) => [longCode, chartTable]));
      for (const { accountMainID, sourceJournalID } of lines) {
        const table = tableOf.get(accountMainID);
        if (["sales", "purchases"].includes(sourceJournalID)) expect(sourceJournalID, accountMainID).toBe(table);
      }
    }
  });

  test("the rents of the foreign property book are sales, and its costs are purchases", () => {
    const { lines } = JSON.parse(written["marlow-lettings-2025-26"]);
    const journalsOf = (words) =>
      lines.filter(({ detailComment }) => words.test(detailComment)).map(({ sourceJournalID }) => sourceJournalID);
    expect(journalsOf(/^Rent, /)).toEqual(["sales", "sales", "sales"]);
    expect(journalsOf(/repair|fridge|washing machine/)).toEqual(["purchases", "purchases", "purchases", "purchases"]);
  });

  test("the book of the quarterly update has the name of the business that the simulator lists", () => {
    const { book } = JSON.parse(written["hill-street-builders-2024-25"]);
    expect(book.entityInformation.organizationIdentifier).toBe(DEFAULT_TRADING_NAME);
  });
});
