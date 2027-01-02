// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/read-package-refusals.test.js
// What a page says of a package with a file or a tab that is not there, or with a workbook twice, as the diya-gl package reads it.

import { beforeAll, expect, test } from "vitest";
import { readBookSource } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { PRODUCTS } from "@diy-accounting-uk/diya-gl/dist/app/lib/products.js";
import {
  withForeignWorkbook,
  withoutWorkbook,
  withRenamedTab,
  withSecondCopy,
  writtenPackage,
} from "@app/test-helpers/workbookPackages.js";
import { notReadReason } from "../public/lib/later-format.js";
import { secondCopyQuestionOf } from "../public/lib/second-copy-question.js";

const readZip = (bytes, answers = {}) => readBookSource(bytes, "accounts.zip", { products: PRODUCTS, ...answers });
const errorOf = (reading) =>
  reading.then(
    () => null,
    (error) => error,
  );

let written;
beforeAll(async () => {
  written = await writtenPackage();
}, 120_000);

test("a package with no Purchases.xlsx, and one with a tab renamed, say which and what to do", async () => {
  const gone = await errorOf(readZip(await withoutWorkbook(written, "Purchases.xlsx")));
  expect(notReadReason(gone)).toBe("Purchases.xlsx is not in this zip. Put all the workbooks of the package in one zip and load it again.");
  const renamed = await errorOf(readZip(await withRenamedTab(written)));
  expect(notReadReason(renamed)).toBe(
    "This is our Company package, but the sheet “May” is not in Sales.xlsx. If you renamed the sheet, name it “May” again, save, and load the zip again. If you deleted it, load a copy of the zip from before that.",
  );
}, 60_000);

test("a zip with a workbook twice is a question, and is read with the one picked", async () => {
  const twice = await withSecondCopy(written);
  const { kind, copies, answered } = secondCopyQuestionOf(await errorOf(readZip(twice)));
  expect(kind).toBe("second-copy");
  expect(copies.map(({ name, readBy }) => [name, readBy])).toEqual([
    ["Purchases.xlsx", "every figure"],
    ["Purchases(AutoRecovered).xlsx", null],
  ]);
  const totalOf = (lines) =>
    lines.filter(({ sourceJournalID }) => sourceJournalID === "purchases").reduce((sum, { amount }) => sum + amount, 0);
  const [own, other] = await Promise.all(copies.map(({ name }) => readZip(twice, { use: [...answered, name] })));
  expect(totalOf(own.lines)).not.toBe(totalOf(other.lines));
}, 120_000);

test("a workbook that is no file of the package is named by the read", async () => {
  expect((await readZip(await withForeignWorkbook(written))).notRead.map((name) => name.split("/").at(-1))).toEqual(["Budget.xlsx"]);
}, 60_000);
