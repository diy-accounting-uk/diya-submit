// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/itsa-calculation-record.test.js

import { describe, test, expect } from "vitest";
import {
  businessLabel,
  calculationCopyHtml,
  calculationNote,
  calculationTypeLabel,
  declarationCopyHtml,
  formatLongDate,
  formatNino,
  formatTimestamp,
  taxBreakdownRows,
} from "../public/lib/itsa-calculation-record.js";

const NEVER_PRINTED = /undefined|null|NaN|\[object|Invalid Date|\(\)/;

describe("formatLongDate", () => {
  test("reads a date and the date of a timestamp", () => {
    expect(formatLongDate("2025-04-05")).toBe("5 April 2025");
    expect(formatLongDate("2025-04-05T23:00:00Z")).toBe("5 April 2025");
  });
  test.each([undefined, null, 5, "", "soon", "2025-13-01", "2025-00-10", "2025-04-45"])("returns null for %s", (value) => {
    expect(formatLongDate(value)).toBeNull();
  });
});

describe("formatTimestamp", () => {
  test("prints UK time, in summer and in winter", () => {
    expect(formatTimestamp("2026-10-24T13:03:44.000Z")).toBe("24 October 2026 at 14:03");
    expect(formatTimestamp("2026-12-01T09:05:00Z")).toBe("1 December 2026 at 09:05");
  });
  test.each([undefined, null, "", "2026-10-24", "not a timestamp", "2026-99-99T00:00:00Z"])("returns null for %s", (value) => {
    expect(formatTimestamp(value)).toBeNull();
  });
});

describe("labels", () => {
  test("a National Insurance number prints in groups, or as given, or not at all", () => {
    expect(formatNino("ab123456c")).toBe("AB\u00a012\u00a034\u00a056\u00a0C");
    expect(formatNino("QQ ODD")).toBe("QQ ODD");
    expect(formatNino("")).toBeNull();
    expect(formatNino(undefined)).toBeNull();
  });
  test("a calculation type prints in words", () => {
    expect(calculationTypeLabel("intent-to-finalise")).toBe("Intent to finalise");
    expect(calculationTypeLabel("new-hmrc-type")).toBe("New hmrc type");
    expect(calculationTypeLabel(undefined)).toBeNull();
  });
  test("a business prints by name, then kind, with its id only when HMRC gave one", () => {
    expect(businessLabel({ incomeSourceName: "Joinery", incomeSourceId: "X1" })).toBe("Joinery (X1)");
    expect(businessLabel({ incomeSourceType: "uk-property", incomeSourceId: "X2" })).toBe("UK property (X2)");
    expect(businessLabel({ incomeSourceType: "self-employment" })).toBe("Self-employment");
    expect(businessLabel({})).toBe("Business");
    expect(businessLabel(null)).toBe("Business");
  });
});

describe("calculationCopyHtml", () => {
  const rows = [
    { field: "a", label: "Income Tax", value: 6200.12, kind: "money", valueId: "incomeTaxAmount" },
    { field: "b", label: "National Insurance", value: undefined, kind: "money" },
  ];

  test("prints HMRC's figures, id, period and timestamp", () => {
    const html = calculationCopyHtml({
      calculation: {
        metadata: {
          calculationId: "abc-123",
          calculationTimestamp: "2026-10-24T13:03:44Z",
          periodFrom: "2025-04-06",
          periodTo: "2026-04-05",
        },
        calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: 7654.32 } },
      },
      nino: "AB123456C",
      taxYear: "2025-26",
      calculationType: "in-year",
      breakdownRows: rows,
      allowanceRows: [{ field: "p", label: "Personal Allowance", value: 12570, kind: "money" }],
    });
    expect(html).toContain('<span id="totalIncomeTaxAndNicsDue">7,654.32</span>');
    expect(html).toContain('<span id="incomeTaxAmount">6,200.12</span>');
    expect(html).toContain("abc-123");
    expect(html).toContain("6 April 2025 to 5 April 2026");
    expect(html).toContain("24 October 2026 at 14:03");
    expect(html).toContain("AB\u00a012\u00a034\u00a056\u00a0C");
    expect(html).toContain("Estimate calculated by HMRC");
    expect(html).not.toMatch(NEVER_PRINTED);
  });

  test.each([undefined, null, {}, { metadata: null, calculation: null }, { metadata: "x", calculation: [] }])(
    "prints only dashes and plain words for a calculation of %j",
    (calculation) => {
      const html = calculationCopyHtml({ calculation, breakdownRows: rows, allowanceRows: [] });
      expect(html).not.toMatch(NEVER_PRINTED);
      expect(html).toContain("Not given by HMRC");
      expect(html).toContain("HMRC's calculation carries no allowances or deductions.");
      expect(html).not.toContain("Your businesses");
    },
  );

  test("gives each business a table of its own, skipping entries that are not objects", () => {
    const html = calculationCopyHtml({
      calculation: {
        calculation: { businessProfitAndLoss: [null, "x", { incomeSourceId: "X1", taxableProfit: -5 }, { taxableProfit: 10 }] },
      },
      breakdownRows: [],
      allowanceRows: [],
    });
    expect(html).toContain('<p class="entity">Business</p>\n<p class="reference">X1</p>');
    expect(html).toContain("(5.00)");
    expect(html.match(/<p class="entity">Business<\/p>/g) || []).toHaveLength(2);
    expect(html).not.toMatch(NEVER_PRINTED);
  });

  test("escapes HMRC text that reaches the page", () => {
    const html = calculationCopyHtml({
      calculation: { calculation: { businessProfitAndLoss: [{ incomeSourceName: "<img src=x>", taxableProfit: 1 }] } },
      nino: "<b>",
      breakdownRows: [],
      allowanceRows: [],
    });
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>");
  });
});

describe("the words of each kind of calculation", () => {
  const copyOf = (calculationType) =>
    calculationCopyHtml({
      calculation: { calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: 100 } } },
      calculationType,
      breakdownRows: [],
      allowanceRows: [],
    });
  const OWED = /What is due|you owe for|is due by 31 January/;

  test("an in-year calculation is an estimate, with nothing to pay from it and what it leaves out", () => {
    const html = copyOf("in-year");
    expect(html).toContain("HMRC's estimate so far");
    expect(html).toContain("Nothing is to be paid from it now.");
    expect(html).toContain("It leaves out income that HMRC has not been told of yet.");
    expect(html).toContain("Estimated Income Tax and National Insurance");
    expect(html).not.toMatch(OWED);
    expect(calculationNote("in-year")).toContain("You do not need to pay any tax from it now");
  });

  test("a calculation to confirm has nothing to pay from it until it is confirmed", () => {
    expect(copyOf("intent-to-finalise")).toContain("Nothing is to be paid from it until you send your final declaration.");
    expect(copyOf("intent-to-finalise")).toContain("not yet declared");
    expect(copyOf("intent-to-amend")).toContain("stands until you confirm them");
    expect(calculationNote("intent-to-amend")).toContain("Nothing more is to be paid from it until you confirm the change.");
    for (const type of ["intent-to-finalise", "intent-to-amend"]) expect(copyOf(type)).not.toMatch(OWED);
  });

  test.each(["declare-finalisation", "final-declaration", "confirm-amendment"])("%s says what is due and when", (type) => {
    expect(copyOf(type)).toContain("What is due");
    expect(copyOf(type)).toContain("due by 31 January after it ends");
    expect(calculationNote(type)).toContain("due by 31 January after it ends");
  });

  test.each([undefined, "", "new-hmrc-type", "toString"])("a calculation of the kind %j is not called an estimate or a bill", (type) => {
    expect(copyOf(type)).not.toMatch(OWED);
    expect(copyOf(type)).not.toMatch(/estimate/i);
    expect(calculationNote(type)).toContain("do not pay from it");
  });
});

describe("the lines of Income Tax and National Insurance", () => {
  const catalogueRowsOf = (tax) => [
    { field: "taxCalculation.incomeTax.totalIncomeTaxDue", label: "Income Tax", value: tax.incomeTax?.totalIncomeTaxDue },
    { field: "taxCalculation.nics.totalNic", label: "National Insurance", value: tax.nics?.totalNic },
    { field: "taxCalculation.totalTaxDeducted", label: "Tax already deducted", value: tax.totalTaxDeducted },
  ];
  const linesOf = (tax) => taxBreakdownRows({ taxCalculation: tax }, catalogueRowsOf(tax));
  const copyOf = (tax) =>
    calculationCopyHtml({
      calculation: { calculation: { taxCalculation: tax } },
      calculationType: "in-year",
      breakdownRows: linesOf(tax),
      allowanceRows: [],
    });

  test("the Income Tax line takes the furthest amount that HMRC gave, under that amount's name", () => {
    const tax = {
      incomeTax: { incomeTaxCharged: 66000, incomeTaxDueAfterReliefs: 65350 },
      nics: { totalNic: 6239.74 },
      totalIncomeTaxAndNicsDue: 71589.74,
    };
    expect(linesOf(tax)[0]).toMatchObject({
      field: "taxCalculation.incomeTax.incomeTaxDueAfterReliefs",
      label: "Income Tax after reliefs",
      value: 65350,
      valueId: "incomeTaxAmount",
    });
    expect(copyOf(tax)).not.toContain("gives no line for the difference");
  });

  test("HMRC's own Income Tax total stands before any earlier amount", () => {
    expect(linesOf({ incomeTax: { incomeTaxCharged: 900, totalIncomeTaxDue: 0 } })[0]).toMatchObject({ label: "Income Tax", value: 0 });
  });

  test("a record with no Income Tax amount says so, and names the difference from the total", () => {
    const html = copyOf({ incomeTax: {}, nics: { totalNic: 6239.74 }, totalIncomeTaxAndNicsDue: 71589.74 });
    expect(html).toContain("HMRC's calculation does not give the Income Tax amount.");
    expect(html).toContain("These lines come to £6,239.74 and HMRC's total is £71,589.74.");
    expect(html).toContain("the difference of £65,350.00.");
  });

  test("a charge that HMRC counts has its own line, tax deducted comes off, and the lines then meet the total", () => {
    const tax = {
      incomeTax: { totalIncomeTaxDue: 1000.1 },
      nics: { totalNic: 200.2 },
      totalStudentLoansRepaymentAmount: 90,
      totalRoyaltyPaymentsTaxCharged: 0,
      totalTaxDeducted: 300,
      totalIncomeTaxAndNicsDue: 990.3,
    };
    expect(linesOf(tax).map((row) => row.label)).toEqual([
      "Income Tax",
      "National Insurance",
      "Student loan repayments",
      "Tax already deducted",
    ]);
    expect(copyOf(tax)).not.toContain("gives no line for the difference");
  });

  test("a calculation with no total states no difference", () => {
    expect(copyOf({ incomeTax: { totalIncomeTaxDue: 5 } })).not.toContain("difference");
  });
});

describe("declarationCopyHtml", () => {
  test("shows the total, calculation id and the declaration time, accepted", () => {
    const html = declarationCopyHtml({
      calculation: {
        metadata: { calculationTimestamp: "2026-10-24T13:03:44Z" },
        calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: 100 } },
      },
      nino: "AB123456C",
      taxYear: "2025-26",
      calculationId: "calc-1",
      filedAt: "2026-10-24T13:20:05.123Z",
      breakdownRows: [{ field: "a", label: "Income Tax", value: 90, kind: "money" }],
    });
    expect(html).toContain("Accepted by HMRC");
    expect(html.match(/calc-1/g)).toHaveLength(1);
    expect(html).toContain("24 October 2026 at 14:20");
    expect(html).toContain("Based on the calculation HMRC made on 24 October 2026 at 14:03");
    expect(html).toContain('<span id="declaredTotalDue">100.00</span>');
    expect(html).toContain("How the total is made up");
    expect(html).toContain("due by 31 January after it ends");
    expect(html).toContain("the difference of £10.00");
    expect(html).not.toMatch(NEVER_PRINTED);
  });

  test("leaves out the breakdown when the page no longer holds the calculation, and a time it was not given", () => {
    const html = declarationCopyHtml({
      calculation: { calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: 100 } } },
      calculationId: "calc-1",
      filedAt: "garbage",
      breakdownRows: [{ field: "a", label: "Income Tax", value: undefined, kind: "money" }],
    });
    expect(html).not.toContain("How the total is made up");
    expect(html).toContain("Not recorded");
    expect(html).not.toMatch(NEVER_PRINTED);
  });
});
