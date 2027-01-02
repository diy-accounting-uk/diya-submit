// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/vat-fill-period.test.js
// A return is refused when its figures' period differs from the form's by more than HMRC's match allows, so a fill
// records the period of its figures. A book's figures are for a quarter that ends on a month end, or for a shorter or a
// longer period to one, as a first VAT period can be, inside the book's months: for any other period the engine refuses, and it never answers with other dates
// than it was asked for.

import fs from "node:fs";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import JSZip from "jszip";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { deriveVatReturn } from "@diy-accounting-uk/diya-gl";
import { readBookSource, writeBookJson } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { PRODUCTS } from "@diy-accounting-uk/diya-gl/dist/app/lib/products.js";
import { stampBook } from "@diy-accounting-uk/diya-gl/dist/app/lib/provenance.js";
import { validatedVatFillSource } from "@app/services/vatFillSource.js";
import { prepareVatReturn } from "../../mcp/lib/handoff-tools.js";
import { reverseChargeNote } from "../../mcp/lib/vat-tools.js";

vi.mock("../public/lib/book-store.js", async (importOriginal) => ({ ...(await importOriginal()), keepBook: async () => {} }));
const { fillVat, applyVatHandoff, otherFileAnswer, recordsNotes } = await import("../public/lib/vat-fill.js");

const BOOKS = ["brickwork-pro-ltd-vat", "brickwork-pro-se-vat", "precision-code-ltd-full"];
const OTHER_PERIODS = [
  ["a period that opens before the book's months", "2025-03-14", "2025-07-31"],
  ["a quarter that does not end on a month end", "2026-01-08", "2026-04-07"],
];
const LATER_STARTS = [
  ["a month", "2026-03-01", "2026-03-31"],
  ["a first period of an odd length", "2025-05-14", "2025-07-31"],
  ["a quarter that starts four days late", "2026-01-05", "2026-03-31"],
];
const LONG_FIRST_PERIODS = [
  ["five months from the day of registration", "2025-05-14", "2025-09-30"],
  ["a whole year", "2025-04-01", "2026-03-31"],
];
const BOXES = ["vatDueSales", "vatReclaimedCurrPeriod"];

const isoDate = (year, monthIndex, day) => new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);
// The quarters that end in each month of the books' accounting years.
const QUARTERS = Array.from({ length: 10 }, (_, index) => [isoDate(2025, 3 + index, 1), isoDate(2025, 6 + index, 0)]);

class Refusal extends Error {}

function formHolding(fields) {
  return {
    boxes: BOXES,
    fieldValue: (id) => fields[id] ?? "",
    setField: (id, text) => (fields[id] = text),
    figureText: String,
    withoutFinalStop: (text) => text.replace(/\.$/, ""),
    refusal: (text) => new Refusal(text),
    loadBundle: async () => bundle,
  };
}

const sources = {};
beforeAll(async () => {
  globalThis.longDate = { dayText: (isoText) => isoText };
  globalThis.document = { getElementById: () => null };
  for (const name of BOOKS) {
    const zip = new JSZip();
    for (const file of ["book.toml", "lines.jsonl"]) zip.file(file, fs.readFileSync(path.join("mcp/test/fixtures", name, file)));
    sources[name] = await readBookSource(await zip.generateAsync({ type: "uint8array" }), `${name}.zip`, { products: PRODUCTS });
  }
});

const bundle = {
  deriveVatReturn,
  stampBook,
  writeBookJson: () => "{}",
  readBookSource: (bytes, name) => readBookSource(bytes, name, { products: PRODUCTS }),
};
const fill = (name, fields) => fillVat({ bundle, source: sources[name], fileName: `${name}.zip` }, formHolding(fields));

describe("a sub-contractor's bill with no VAT, which a spreadsheet holds with no word of the reverse charge", () => {
  const QUARTER = { periodStart: "2025-04-01", periodEnd: "2025-06-30" };
  const unsaid = (vat, ...entryNumbers) => ({ entryNumbers, vat });
  const fillSaying = (reverseChargeUnsaid, { name = "brickwork-pro-ltd-vat", period = QUARTER } = {}) => {
    const fields = { ...period };
    const answering = { ...bundle, deriveVatReturn: async (...args) => ({ ...(await deriveVatReturn(...args)), reverseChargeUnsaid }) };
    return fillVat({ bundle: answering, source: sources[name], fileName: "accounts.zip" }, formHolding(fields)).then(
      ({ message, notes }) => ({
        message,
        note: recordsNotes(notes).join(" "),
        fields,
      }),
    );
  };

  test.each([
    [
      "one bill",
      unsaid(1800, "PUR-1"),
      "1 sub-contractor's bill has no VAT",
      "each too low by up to £1,800.00",
      "add that VAT to G9 and to G15",
    ],
    [
      "bills",
      unsaid(3600, "PUR-1", "PUR-2"),
      "2 sub-contractors' bills or credit notes have no VAT",
      "each too low by up to £3,600.00",
      "add that VAT to G9 and to G15",
    ],
    [
      "one credit note",
      unsaid(-100, "PUR-1"),
      "1 sub-contractor's credit note has no VAT",
      "each too high by up to £100.00",
      "take that VAT off G9 and off G15",
    ],
    [
      "credit notes that outweigh the bills",
      unsaid(-250.5, "PUR-1", "PUR-2"),
      "2 sub-contractors' bills or credit notes have no VAT",
      "each too high by up to £250.50",
      "take that VAT off G9 and off G15",
    ],
  ])("%s: the boxes fill, and the note beside them has the VAT, its side and the correction", async (_name, said, ...words) => {
    const { message, note, fields } = await fillSaying(said);
    for (const text of [...words, "box 5 is right", "open Vatreturns.xlsx, "]) expect(note).toContain(text);
    expect(message).not.toContain("reverse charge");
    expect(fields.vatDueSales).not.toBe("");
  });

  test("a Self Employed return names its own VAT workbook", async () => {
    const { note } = await fillSaying(unsaid(1800, "PUR-1"), { name: "brickwork-pro-se-vat" });
    expect(note).toContain("open Vat.xlsx, add that VAT");
  });

  test("a period that is no whole quarter has no sheet there, so its boxes go in a spreadsheet of the person's own", async () => {
    for (const periodStart of ["2025-05-14", "2025-05-01"]) {
      const { note } = await fillSaying(unsaid(1800, "PUR-1"), { period: { ...QUARTER, periodStart } });
      expect(note).toContain("work out the nine boxes in a spreadsheet of your own");
      expect(note).not.toContain("G9");
    }
  });

  test("a return with no such bill says nothing of the reverse charge", async () => {
    expect((await fillSaying(undefined)).note).toBe("");
  });

  test("the form's note says of the boxes what the connector says, and gives the steps of this page in their order", async () => {
    for (const said of [unsaid(1800, "A"), unsaid(3600, "A", "B"), unsaid(-100, "A"), unsaid(-250.5, "A", "B")]) {
      for (const period of [QUARTER, { ...QUARTER, periodStart: "2025-05-14" }]) {
        const { note } = await fillSaying(said, { period });
        const [ofBoxes, steps] = note.split(" To correct them, ");
        expect(ofBoxes).toBe(reverseChargeNote({ reverseChargeUnsaid: said, ...period }, "Company").split(" To correct them, ")[0]);
        expect(steps).toContain("Press “Change the source” on this page, and load it under “Your own spreadsheet?”.");
        expect(steps).not.toContain("on the VAT form");
      }
    }
  });

  const OVER_THE_YEAR_END = { periodStart: "2026-02-01", periodEnd: "2026-04-30" };
  const answering = (reverseChargeUnsaid) => ({
    ...bundle,
    deriveVatReturn: async (...args) => ({ ...(await deriveVatReturn(...args)), reverseChargeUnsaid }),
  });

  test.each([
    ["each has one", unsaid(1800, "PUR-1"), unsaid(200, "PUR-9"), "2 sub-contractors' bills or credit notes have no VAT", "£2,000.00"],
    ["the second has one", undefined, unsaid(200, "PUR-9"), "1 sub-contractor's bill has no VAT", "£200.00"],
  ])("a return from two files adds the bills of both, and names no one workbook: %s", async (_name, first, second, ...words) => {
    const source = sources["brickwork-pro-ltd-vat"];
    const notCovered = [{ from: "2026-02-01", to: "2026-03-31", lines: 0 }];
    const ofSecond = { ...answering(second) };
    ofSecond.deriveVatReturn = async (...args) => ({ ...(await answering(second).deriveVatReturn(...args)), notCovered });
    const file = { source, fileName: "next-year.zip" };
    const other = await otherFileAnswer({ ...file, bundle: ofSecond }, OVER_THE_YEAR_END, formHolding({}));
    const answers = { ...OVER_THE_YEAR_END, other };
    const { notes } = await fillVat({ ...file, bundle: answering(first), answers }, formHolding({ ...OVER_THE_YEAR_END }));
    for (const text of [...words, "in a spreadsheet of your own"]) expect(recordsNotes(notes).join(" ")).toContain(text);
  });

  test("a link's DIYA-GL book that came from a spreadsheet has the note too", async () => {
    const figures = Object.fromEntries(BOXES.map((id) => [id, 1]));
    const { book, lines } = sources["brickwork-pro-ltd-vat"];
    const handoff = {
      route: "diya-gl-book",
      sourceFileName: "accounts.zip",
      packageVersion: "4.0.0",
      period: QUARTER,
      figures,
      notCovered: [],
      leftOut: [],
      leftOutCount: 0,
      sideUnclear: [],
      sideUnclearCount: 0,
      carried: { product: "ltd", bookDeflated: deflateRawSync(writeBookJson(book, lines)).toString("base64url") },
    };
    const page = { ...formHolding({}), loadBundle: async () => answering(unsaid(-100, "PUR-1")) };
    const { notes } = await applyVatHandoff(handoff, page);
    expect(recordsNotes(notes).join(" ")).toContain("open Vatreturns.xlsx, take that VAT off G9 and off G15");
  });
});

// The quarters that run over the start and the end of the books' accounting year, with the days that the books do not hold.
const OVER_A_YEAR_END = [
  ["2025-02-01", "2025-04-30", "2025-02-01", "2025-03-31"],
  ["2025-03-01", "2025-05-31", "2025-03-01", "2025-03-31"],
  ["2026-02-01", "2026-04-30", "2026-04-01", "2026-04-30"],
  ["2026-03-01", "2026-05-31", "2026-04-01", "2026-05-31"],
];

test.each(OVER_A_YEAR_END)("a quarter from %s to %s fills once the person says that %s to %s held nothing", async (...days) => {
  const [periodStart, periodEnd, from, to] = days;
  const fields = { periodStart, periodEnd };
  const page = formHolding(fields);
  const file = { bundle, source: sources["brickwork-pro-ltd-vat"], fileName: "book.zip" };
  const refused = await fillVat(file, page).catch((error) => error);
  expect(refused).toBeInstanceOf(Refusal);
  expect(refused.question).toMatchObject({ kind: "days", notCovered: [{ from, to, lines: 0 }], period: { periodStart, periodEnd } });
  expect(fields).toEqual({ periodStart, periodEnd });

  const answers = { periodStart, periodEnd, nothingOnDays: true };
  const { fillSource } = await fillVat({ ...file, answers }, page);
  expect(fillSource).toMatchObject({ periodStart, periodEnd, nothingOn: [{ from, to }] });
  const errors = [];
  expect(validatedVatFillSource(fillSource, errors, { periodStart, periodEnd })).not.toBeNull();
  expect(errors).toEqual([]);

  const ofAnotherPeriod = { ...answers, periodEnd: "2025-06-30" };
  await expect(fillVat({ ...file, answers: ofAnotherPeriod }, formHolding({ periodStart, periodEnd }))).rejects.toThrow(
    /Nothing filled yet/,
  );
});

describe.each(BOOKS)("the period of a fill from %s", (name) => {
  test("is the form's for each quarter that ends on a month end, with the start given or left to the book", async () => {
    for (const [periodStart, periodEnd] of QUARTERS) {
      for (const fields of [{ periodStart, periodEnd }, { periodEnd }]) {
        const { fillSource } = await fill(name, fields);
        expect(fillSource).toMatchObject({ periodStart, periodEnd });
        expect(fields).toMatchObject({ periodStart, periodEnd });
        const errors = [];
        validatedVatFillSource(fillSource, errors, {
          periodStart: fields.periodStart,
          periodEnd: fields.periodEnd,
        });
        expect(errors).toEqual([]);
      }
    }
  }, 60000);

  test.each(OTHER_PERIODS)("is refused for %s, and nothing fills", async (_kind, periodStart, periodEnd) => {
    const fields = { periodStart, periodEnd };
    await expect(fill(name, fields)).rejects.toThrow(/Nothing filled/);
    expect(fields).toEqual({ periodStart, periodEnd });
  });

  test.each(LATER_STARTS)("is the form's for %s, and the note says which entries it leaves out", async (_kind, periodStart, periodEnd) => {
    const fields = { periodStart, periodEnd };
    const { fillSource, notes } = await fill(name, fields);
    expect(fillSource).toMatchObject({ periodStart, periodEnd });
    expect(fields).toMatchObject({ periodStart, periodEnd });
    expect(recordsNotes(notes).join(" ")).toMatch(new RegExp(`\\d+ (entry|entries) dated before ${periodStart} (is|are) in no box`));
  });

  test.each(LONG_FIRST_PERIODS)("is the form's for %s, and no entry is said to be left out", async (_kind, periodStart, periodEnd) => {
    const fields = { periodStart, periodEnd };
    const { fillSource, notes } = await fill(name, fields);
    expect(fillSource).toMatchObject({ periodStart, periodEnd });
    expect(fields).toMatchObject({ periodStart, periodEnd });
    expect(recordsNotes(notes).join(" ")).not.toContain("in no box");
    const { period } = await prepareVatReturn(sources[name], { periodStart, periodEnd });
    expect(period).toEqual({ periodStart, periodEnd });
  });

  test.each([
    [
      "2025-03-14",
      "2025-07-31",
      /^This DIYA-GL book's months start on 2025-04-01, so the VAT period from 2025-03-14 to 2025-07-31 is not one/,
    ],
    ["2025-08-01", "2025-07-31", /^A VAT period starts on or before the day it ends, and 2025-08-01 to 2025-07-31 is not one\./],
  ])("from %s to %s is refused with the library's reason, and its dates as the page writes them", async (periodStart, periodEnd, words) => {
    await expect(fill(name, { periodStart, periodEnd })).rejects.toThrow(words);
  });

  test("prepare_vat_return's link carries the period it was asked for, and is refused for any other", async () => {
    const { book, lines } = sources[name];
    const session = { book, lines };
    const { period } = await prepareVatReturn(session, { periodStart: "2026-01-01", periodEnd: "2026-03-31" });
    expect(period).toEqual({ periodStart: "2026-01-01", periodEnd: "2026-03-31" });
    for (const [, periodStart, periodEnd] of OTHER_PERIODS)
      await expect(prepareVatReturn(session, { periodStart, periodEnd })).rejects.toThrow();
  });
});

describe("a period a few days from a quarter", () => {
  const MARCH_QUARTER = { periodStart: "2026-01-01", periodEnd: "2026-03-31" };
  const NEAR_PERIODS = [
    ["ends on 2 April", "2026-01-01", "2026-04-02"],
    ["starts on 30 March", "2025-03-30", "2025-06-30"],
  ];

  test.each(NEAR_PERIODS)(
    "that %s fills nothing from a book, also when no line is dated near it",
    async (_kind, periodStart, periodEnd) => {
      const whole = sources["brickwork-pro-ltd-vat"];
      const midMonth = { ...whole, lines: whole.lines.filter((line) => /-1\d$/.test(line.postingDate)) };
      for (const source of [whole, midMonth]) {
        const fields = { periodStart, periodEnd };
        await expect(fillVat({ bundle, source, fileName: "book.zip" }, formHolding(fields))).rejects.toThrow(/Nothing filled/);
        expect(fields).toEqual({ periodStart, periodEnd });
      }
    },
  );

  test("that starts on 3 January says nothing of entries when none is dated before it", async () => {
    const whole = sources["brickwork-pro-ltd-vat"];
    const source = { ...whole, lines: whole.lines.filter((line) => /-1\d$/.test(line.postingDate)) };
    const page = formHolding({ periodStart: "2026-01-03", periodEnd: "2026-03-31" });
    const { notes } = await fillVat({ bundle, source, fileName: "book.zip" }, page);
    expect(recordsNotes(notes).join(" ")).not.toContain("in no box");
  });

  const handedOff = (carried) => {
    const figures = Object.fromEntries(BOXES.map((id) => [id, 1]));
    return applyVatHandoff(
      {
        route: "mcp-link",
        sourceFileName: "book",
        packageVersion: "4.0.0",
        period: MARCH_QUARTER,
        figures,
        notCovered: [],
        leftOut: [],
        leftOutCount: 0,
        sideUnclear: [],
        sideUnclearCount: 0,
        scheme: "standard",
        carried,
      },
      formHolding({}),
    );
  };
  const faultsFor = (fillSource, period) => {
    const errors = [];
    validatedVatFillSource(fillSource, errors, period);
    return errors;
  };
  const near = { periodStart: "2026-01-03", periodEnd: "2026-03-31" };

  test("takes a link's figures that came without their lines", async () => {
    const { fillSource } = await handedOff({});
    expect(fillSource).toMatchObject({ ...MARCH_QUARTER, figuresOnly: true });
    expect(faultsFor(fillSource, near)).toEqual([]);
  });

  test("refuses a link's figures that came with their book", async () => {
    const book = { format: "diya-gl", version: 1, product: "ltd", book: { entityInformation: {} }, lines: [] };
    const bookDeflated = deflateRawSync(Buffer.from(JSON.stringify(book), "utf8")).toString("base64url");
    const { fillSource } = await handedOff({ product: "ltd", bookDeflated });
    expect(fillSource).not.toHaveProperty("figuresOnly");
    expect(faultsFor(fillSource, MARCH_QUARTER)).toEqual([]);
    expect(faultsFor(fillSource, near)).toEqual([expect.stringContaining("1 January 2026 to 31 March 2026")]);
  });
});
