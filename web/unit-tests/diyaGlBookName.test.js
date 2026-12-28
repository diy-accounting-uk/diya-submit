// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/diyaGlBookName.test.js

import { describe, expect, test } from "vitest";
import { bookDownloadName } from "../public/lib/diya-gl-book-name.js";

describe("the file name of a downloaded DIYA-GL book", () => {
  test.each([
    ["harbour.diya-gl.zip", "harbour.diya-gl.json"],
    ["harbour.diya-gl.json", "harbour.diya-gl.json"],
    ["Accounts 2026.xlsx", "Accounts 2026.diya-gl.json"],
    ["J. Smith Ltd", "J. Smith Ltd.diya-gl.json"],
    ["St. Mary's Cafe", "St. Mary's Cafe.diya-gl.json"],
    ["Smith.Jones", "Smith.Jones.diya-gl.json"],
    ["", "book.diya-gl.json"],
    [undefined, "book.diya-gl.json"],
  ])("of %s is %s", (name, expected) => {
    expect(bookDownloadName(name)).toBe(expected);
  });
});
