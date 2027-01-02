// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/data/bookFields.test.js
// app/data/book-fields.json names each field of a DIYA-GL book that the services, the assistant's tools and the pages read.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { bookFieldReads, firstFormatOfFields } from "@app/test-helpers/bookFieldReads.js";

const LIST = JSON.parse(readFileSync("app/data/book-fields.json", "utf8"));
const LISTED = new Set(LIST.fields.map(({ field }) => field));
// Files that a build or another project writes.
const NOT_OURS = /^web\/public\/(lib\/books-bundle\.js|docs\/|tests\/)|vendor|\.min\.js$/;

let firstFormats;
beforeAll(async () => {
  firstFormats = await firstFormatOfFields();
});

function readsByFile() {
  const files = execFileSync("git", ["ls-files", "app/services", "mcp/lib", "web/public"], { encoding: "utf8" })
    .split("\n")
    .filter((file) => file.endsWith(".js") && !NOT_OURS.test(file));
  const sources = files.map((file) => [file, readFileSync(file, "utf8")]);
  // The books bundle reads a book in the functions that end the template in its build script.
  const [functions] = readFileSync("scripts/build-books-bundle.mjs", "utf8").match(
    /^export async function companyFormFiguresFromBook[\s\S]*?(?=\n`;)/m,
  );
  sources.push(["scripts/build-books-bundle.mjs", functions]);
  return sources.map(([file, source]) => [file, bookFieldReads(source, firstFormats)]);
}

const unlisted = (reads) =>
  reads.flatMap(([file, fields]) => fields.filter((field) => !LISTED.has(field)).map((field) => `${file}: ${field}`));

describe("the list of the fields of a DIYA-GL book", () => {
  test("has each field that the code reads, and no field that no code reads", () => {
    const reads = readsByFile();
    expect(unlisted(reads), "add the field to app/data/book-fields.json, with what a filing does when a book has none").toEqual([]);
    const read = new Set(reads.flatMap(([, fields]) => fields));
    expect([...LISTED].filter((field) => !read.has(field))).toEqual([]);
  });

  test("names each field once, the format it came in, the filings that use it and what its absence means to each", () => {
    expect(LISTED.size).toBe(LIST.fields.length);
    for (const { field, firstFormat, filings, required, absent } of LIST.fields) {
      expect(firstFormat, field).toBe(firstFormats.get(field)?.replace("v", "diya-gl/"));
      expect(LIST.filings, field).toEqual(expect.arrayContaining(filings));
      expect(required === true, `${field} is required, or its absence has a meaning`).toBe(absent === undefined);
      if (required) continue;
      const meanings = typeof absent === "string" ? [absent] : Object.values(absent);
      expect(Object.keys(LIST.absent), field).toEqual(expect.arrayContaining(meanings));
      if (typeof absent !== "string") expect(Object.keys(absent).sort(), field).toEqual([...filings].sort());
    }
  });
});

describe("finding the fields that a source reads", () => {
  test.each([
    ["a field of a book", "const f = (book) => book.stock;", ["stock"]],
    [
      "a field that a constant holds",
      "const f = (book) => { const info = book.documentInfo ?? {}; return info.language; };",
      ["documentInfo", "documentInfo.language"],
    ],
    ["a field taken apart", "const { stock: { closingValue } } = session.book;", ["stock", "stock.closingValue"]],
    ["a parameter that takes a book apart", "function f({ hpAgreements = [] }) { return hpAgreements.length; }", ["hpAgreements"]],
    ["each item of a list", "const f = (book) => (book.loans ?? []).filter((loan) => loan.lender);", ["loans", "loans[].lender"]],
    ["one item of a list", "const f = (book) => book.members?.[0]?.shares;", ["members", "members[].shares"]],
    ["a loop", "for (const lease of book.leases) use(lease.payment);", ["leases", "leases[].payment"]],
    [
      "a name that a constant holds",
      'const KEPT = "diya-gl:keepUntil"; const f = (book) => book[KEPT]?.reason;',
      ["diya-gl:keepUntil", "diya-gl:keepUntil.reason"],
    ],
    ["the format's own prefix, wherever it is read", 'const f = (x) => x["diya-gl:nino"];', ["entityInformation.diya-gl:nino"]],
    ["a name of the prefix that no format has", 'const f = (book) => book["diya-gl:unheardOf"];', ["diya-gl:unheardOf"]],
    ["a line", "const f = (lines) => lines.map((line) => line.taxCode);", ["lines[].taxCode"]],
  ])("%s", (_kind, source, fields) => {
    expect(bookFieldReads(source, firstFormats)).toEqual(fields);
    expect(unlisted([["a.js", fields]]).length, "the list would fail on it").toBeGreaterThan(0);
  });

  test.each([
    ["a field that is written", 'const f = (book) => { book.stock = {}; return { "diya-gl:nino": 1 }; };'],
    ["a field of another thing", "const f = (order, { budget, limit }) => order.stock + budget.amount + limit;"],
  ])("is not %s", (_kind, source) => expect(bookFieldReads(source, firstFormats)).toEqual([]));
});
