// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/test-helpers/bookFormats.js
// A made-up company's and a made-up sole trader's DIYA-GL book in each format, as the engine writes it. The sole trader
// lets property. A diya-gl/2 book names no format.

import { readFileSync } from "node:fs";
import path from "node:path";
import { readDiyaGlFiles } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-loader.js";
import { writeBookJson } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";

export const BOOK_FORMATS = ["diya-gl/2", "diya-gl/3", "diya-gl/4", "diya-gl/5"];

/**
 * @param {string} format - one of BOOK_FORMATS
 * @param {"company"|"sole-trader"} kind
 * @returns {{format: string, book: object, lines: object[]}} the book's one-file form
 */
export function bookInFormat(format, kind) {
  const directory = path.join(process.cwd(), "app/unit-tests/fixtures/book-formats", `${format.replace("diya-gl/", "v")}-${kind}`);
  const [toml, rows] = ["book.toml", "lines.jsonl"].map((name) => readFileSync(path.join(directory, name), "utf8"));
  const { book, lines } = readDiyaGlFiles(toml, rows);
  return JSON.parse(writeBookJson(book, lines));
}

export const bytesOfBook = (document) => Buffer.from(JSON.stringify(document), "utf8");

// A field of each part of a book that no version of DIYA-GL has, as a book of a later version or of another program can.
const UNKNOWN = { note: "kept as it is", weights: [1.5, 2], more: { inside: true } };

/** The document with fields that the engine does not know: on the book, on its entity, in a list and on a line. */
export function withUnknownFields(document) {
  const { book, lines, ...rest } = structuredClone(document);
  const [list] = ["directors", "diya-gl:properties"].filter((name) => book[name]);
  if (list) book[list][0].colour = "green";
  return {
    ...rest,
    book: { ...book, laterTable: UNKNOWN, entityInformation: { ...book.entityInformation, laterField: "kept too" } },
    lines: lines.map((line, index) => (index === 0 ? { ...line, laterMark: 7 } : line)),
  };
}

/** The values of those fields in a book that was read or saved, as withUnknownFields puts them there. */
export function unknownFieldsOf({ book, lines }) {
  const [list] = ["directors", "diya-gl:properties"].filter((name) => book[name]);
  return {
    table: book.laterTable,
    entity: book.entityInformation.laterField,
    entry: list && book[list][0].colour,
    line: lines.find((line) => "laterMark" in line)?.laterMark,
  };
}

export const KEPT_FIELDS = { table: UNKNOWN, entity: "kept too", line: 7 };

/** What the book calls the field of the need below. */
export const UNKNOWN_NEED = "a tax rate for each member";

/** The document that says that its figures need a field which the engine does not know. */
export function withUnknownNeed(document) {
  const changed = structuredClone(document);
  changed.book.documentInfo["diya-gl:needs"] = { memberTaxRates: UNKNOWN_NEED };
  return changed;
}

/** The company's document with income tax given back in the last payslip of an employee. */
export function withTaxRefund(document, refund = 120) {
  const changed = structuredClone(document);
  const payslip = changed.lines.findLast((line) => line.sourceJournalID === "payroll" && line["diya-gl:incomeTax"] > 0);
  payslip["diya-gl:netPay"] += payslip["diya-gl:incomeTax"] + refund;
  payslip["diya-gl:incomeTax"] = -refund;
  return changed;
}
