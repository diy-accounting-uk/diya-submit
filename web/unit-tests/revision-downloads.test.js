// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/revision-downloads.test.js
// The downloads of accounts being amended say where the DIYA-GL book differs from the filed accounts in sentences.
// @vitest-environment happy-dom

import { expect, test } from "vitest";
import { showRevisionDownloads } from "../public/lib/revision-downloads.js";

const bundle = {
  readBookSource: async () => ({
    book: {},
    lines: [],
    differences: [
      { code: "net-assets", values: { year: "prior-year", bookAmount: 8200, fileAmount: 8100 } },
      { code: "depreciation", values: { year: "current-year", amount: 1250 } },
    ],
  }),
  writeBookJson: () => "{}",
  canonicalBookToml: () => "",
  canonicalLinesJsonl: () => "",
  stampBook: (book) => book,
};

test("each difference of the book is a sentence", async () => {
  const holder = document.createElement("div");
  await showRevisionDownloads(holder, {
    filedDocument: "<html></html>",
    filleted: false,
    companyNumber: "00000001",
    periodEnd: "2026-03-31",
    loadBundle: async () => bundle,
  });
  expect([...holder.querySelectorAll("#revisionDownloadsDifferences li")].map((item) => item.textContent)).toEqual([
    "Prior year: the book's net assets are £8,200 and the file's £8,100.",
    "Current year: a depreciation charge of £1,250 falls on no asset held at the start of the year.",
  ]);
  expect(holder.querySelector("#revisionDownloadBook")).not.toBeNull();
});
