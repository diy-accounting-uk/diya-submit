// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/company-choice.test.js

import { describe, expect, it } from "vitest";
import { isCompanyNumber } from "../public/lib/company-choice.js";

describe("isCompanyNumber", () => {
  it.each(["00000007", "7", "6846849", " 06846849 ", "SC123456", "sc123456", "NI000001", "R0000001", "IP25549R", "SP2715RS"])(
    "takes %s as a number",
    (text) => expect(isCompanyNumber(text)).toBe(true),
  );

  it.each(["Precision Code Ltd", "TESTCORP", "3M", "A1 Taxis", "1st Choice", "SC", "Studio 54", "B2B"])("takes %s as a name", (text) =>
    expect(isCompanyNumber(text)).toBe(false),
  );
});
