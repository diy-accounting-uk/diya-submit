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
