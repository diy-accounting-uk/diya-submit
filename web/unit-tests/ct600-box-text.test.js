// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/ct600-box-text.test.js

import { describe, test, expect } from "vitest";
import { CT600_BOX_ROWS, TEXT_BOXES } from "../public/lib/ct600-fields.js";
import { ct600BoxText, filingCopyHtml } from "../public/lib/filing-record.js";
import { ctResultCopyHtml } from "../public/lib/filing-result-record.js";

// Each box that holds no amount, as the server fills it.
const ANSWERS = {
  1: ["Precision Code Ltd", "Precision Code Ltd"],
  2: ["00000007", "00000007"],
  3: ["8596148860", "8596148860"],
  4: [0, "Not one of the listed types"],
  30: ["2025-01-01", "1 January 2025"],
  35: ["2025-12-31", "31 December 2025"],
  45: ["yes", "Yes"],
  50: ["yes", "Yes"],
  85: ["yes", "Yes"],
  95: ["yes", "Yes"],
  280: ["yes", "Yes"],
  326: [2, "2"],
  327: [1, "1"],
  328: [3, "3"],
  329: ["yes", "Yes"],
  330: [2024, "2024"],
  340: [19, "19%"],
  380: [2025, "2025"],
  390: [25, "25%"],
  485: ["yes", "Yes"],
  975: ["Sam Patel", "Sam Patel"],
  985: ["Director", "Director"],
};
const AMOUNT_BOXES = CT600_BOX_ROWS.map(({ box }) => box).filter((box) => !(box in ANSWERS));
const BOXES = {
  ...Object.fromEntries(Object.entries(ANSWERS).map(([box, [value]]) => [box, value])),
  ...Object.fromEntries(AMOUNT_BOXES.map((box) => [box, 1234])),
};

describe("a CT600 box's value as the review and the filed copy show it", () => {
  test("an indicator box filed as yes reads Yes", () => {
    expect(ct600BoxText(50, "yes")).toBe("Yes");
    expect(ct600BoxText(85, "yes")).toBe("Yes");
    expect(ct600BoxText(329, "yes")).toBe("Yes");
  });

  test("an amount box has no text, so the record shows it as a figure", () => {
    expect(ct600BoxText(440, 19273.46)).toBeNull();
  });

  test("every box that holds no amount reads as its answer, and every other box is an amount", () => {
    expect([...TEXT_BOXES].sort((a, b) => a - b)).toEqual(Object.keys(ANSWERS).map(Number));
    for (const [box, [value, text]] of Object.entries(ANSWERS)) expect(ct600BoxText(box, value), `box ${box}`).toBe(text);
    for (const box of AMOUNT_BOXES) expect(ct600BoxText(box, 1234), `box ${box}`).toBeNull();
  });

  test("the filed copy shows pounds in the amount boxes alone", () => {
    const html = filingCopyHtml({ kind: "company-tax-return", utr: "8596148860", filed: { boxes: BOXES } }, {});
    const rows = [...html.matchAll(/<tr id="ct600Box(\w+)">(.*?)<\/tr>/gs)];
    expect(rows).toHaveLength(CT600_BOX_ROWS.length);
    for (const [, box, row] of rows) {
      const value = row.match(/<td class="(?:label text-value|figure[^"]*)">.*?<\/td>/s)[0];
      if (box in ANSWERS) expect(value, `box ${box}`).toBe(`<td class="label text-value">${ANSWERS[box][1]}</td>`);
      else expect(value, `box ${box}`).toContain("£");
    }
    expect(html).not.toContain("NaN");
  });

  test("the copy that follows a send shows figures of amount boxes alone", () => {
    const html = ctResultCopyHtml({
      company: { companyName: "Precision Code Ltd", companyNumber: "00000007" },
      utr: "8596148860",
      boxes: BOXES,
      computation: [],
      losses: [],
      outcome: {},
      dateText: "12 November 2026",
    });
    const shown = [...html.matchAll(/Box (\d+)</g)].map(([, box]) => Number(box));
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.filter((box) => !AMOUNT_BOXES.includes(box))).toEqual([]);
    expect(html).not.toContain("NaN");
  });
});
