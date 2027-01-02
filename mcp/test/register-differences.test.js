// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { expect, it } from "vitest";

import { differencesWithSentences } from "../lib/register-differences.js";

it("the assistant gets each amount of the filed accounts in pounds, beside the code and its values", () => {
  const difference = { code: "net-assets", values: { year: "prior-year", bookAmount: 8200, fileAmount: 8100.5 } };
  expect(differencesWithSentences([difference])).toEqual([
    { ...difference, text: "Prior year: the book's net assets are £8,200 and the file's £8,100.50." },
  ]);
});
