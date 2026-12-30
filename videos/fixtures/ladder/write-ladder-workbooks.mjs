// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// Writes the cheese shop's ladder steps L1 to L8, and step L2 run as a partnership, as the workbooks
// the manual and course videos open, each in its step's folder under its product's name: one .xlsx for a single-workbook product (Basic Sole
// Trader, Taxi Driver), the package zip for a product of several workbooks (Self Employed,
// Company). Collabora's title bar shows the .xlsx file's name, so the name is the one a reader
// knows the product by; a package keeps its own workbook names inside the zip, because its
// workbooks link to each other by them. Each file is written by diya-gl's own save_workbook, so
// it is the workbook a customer gets from that book. An existing file is left as it is.

import { existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const PRODUCT_BY_STEP = {
  L1: "BasicSoleTrader",
  L2: "SelfEmployed",
  L3: "SelfEmployed",
  L4: "SelfEmployed",
  L5: "Company",
  L6: "Company",
  L7: "Company",
  L8: "TaxiDriver",
};
const { LADDER_BOOKS } = await import("@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-sample-ladder.js");
const { TOOLS } = await import("@diy-accounting-uk/diya-gl/dist/app/lib/mcp/diya-gl-tools.js");

// The shop opens in the tax year that starts on 6 April, and the ladder dates its first takings two days before it.
const FIRST_TAX_DAY = "2026-04-06";
const withinTheTaxYear = (line) => (line.postingDate < FIRST_TAX_DAY ? { ...line, postingDate: FIRST_TAX_DAY } : line);

for (const [name, { step, book, lines }] of Object.entries(LADDER_BOOKS)) {
  const key = name.endsWith("-partnership") ? `${step}-partnership` : step;
  const folder = join(here, key);
  const stem = join(folder, PRODUCT_BY_STEP[step]);
  if (existsSync(`${stem}.xlsx`) || existsSync(`${stem}.zip`)) {
    console.log(`${key}: kept`);
    continue;
  }
  mkdirSync(folder, { recursive: true });
  const written = await TOOLS.save_workbook.handler(
    {},
    { book, lines: step === "L1" ? lines.map(withinTheTaxYear) : lines, path: `${stem}.out` },
  );
  const path = `${stem}.${written.format === "zip" ? "zip" : "xlsx"}`;
  renameSync(written.path, path);
  console.log(`${key}: ${written.filename} -> ${path} (${written.bytes} bytes)`);
}
