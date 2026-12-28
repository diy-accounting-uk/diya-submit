// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/services/ct600LongPeriod.test.js

import { describe, test, expect } from "vitest";
import { Ct600RefusedError, deriveCt600FromFigures } from "@app/services/ct600Figures.js";
import {
  ACCOUNTING_PERIOD_FIELDS,
  accountingPeriodsOf,
  deriveLongPeriodReturns,
  splitLongPeriodFigures,
} from "@app/services/ct600LongPeriod.js";
import { ltdTaxDataForPeriodEnd } from "@app/services/ct600Xml.js";

const TODAY = "2026-11-11";

// A 15-month period of account, 1 January 2025 to 31 March 2026 (455 days), of a company with no
// associated companies.
function longFigures(overrides = {}) {
  return {
    companyName: "Long Period Example Ltd",
    companyNumber: "00000010",
    utr: "8596148860",
    companyType: 0,
    declarantName: "Alex Example",
    declarantStatus: "Director",
    periodStart: "2025-01-01",
    periodEnd: "2026-03-31",
    profitAndLoss: {
      current: {
        turnover: 250000,
        costOfSales: 50000,
        grossProfit: 200000,
        administrativeExpenses: 81000,
        operatingProfit: 119000,
        interestReceivable: 1000,
        profitBeforeTax: 120000,
        tax: 24962,
        profit: 95038,
      },
    },
    nonTradingLoanRelationshipCredits: 1000,
    depreciation: 6000,
    donations: 2000,
    accountingPeriods: [
      { associatedCompanies: 0, annualInvestmentAllowance: 12000, mainPoolAllowances: 1800, donationsPaid: 2000 },
      {
        associatedCompanies: 0,
        mainPoolAllowances: 363,
        donationsPaid: 0,
        loansToParticipators: { releasedBeforeEnd: false, repayments: [], loans: [{ name: "Alex Example", amount: 15000 }] },
      },
    ],
    ...overrides,
  };
}

function taxData(figures) {
  return {
    ...ltdTaxDataForPeriodEnd(figures.periodStart),
    ...ltdTaxDataForPeriodEnd(accountingPeriodsOf(figures.periodStart, figures.periodEnd)[0].periodEnd),
    ...ltdTaxDataForPeriodEnd(figures.periodEnd),
  };
}

function deriveBoth(figures) {
  return deriveLongPeriodReturns(figures, taxData(figures), { today: TODAY });
}

function refusal(action) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(Ct600RefusedError);
    return error;
  }
  throw new Error("The call did not refuse");
}

describe("accountingPeriodsOf", () => {
  test("gives one accounting period for 12 months or less", () => {
    expect(accountingPeriodsOf("2025-04-01", "2026-03-31")).toEqual([{ periodStart: "2025-04-01", periodEnd: "2026-03-31" }]);
    expect(accountingPeriodsOf("2026-01-01", "2026-03-31")).toEqual([{ periodStart: "2026-01-01", periodEnd: "2026-03-31" }]);
  });

  test("gives the first 12 months and the rest for a longer period", () => {
    expect(accountingPeriodsOf("2025-01-01", "2026-03-31")).toEqual([
      { periodStart: "2025-01-01", periodEnd: "2025-12-31" },
      { periodStart: "2026-01-01", periodEnd: "2026-03-31" },
    ]);
  });

  test("a period of 12 months and a day has a second accounting period of one day", () => {
    expect(accountingPeriodsOf("2025-01-01", "2026-01-01")[1]).toEqual({ periodStart: "2026-01-01", periodEnd: "2026-01-01" });
  });

  test("accepts 18 months and refuses 18 months and a day", () => {
    expect(accountingPeriodsOf("2025-01-01", "2026-06-30")).toHaveLength(2);
    const error = refusal(() => accountingPeriodsOf("2025-01-01", "2026-07-01"));
    expect(error.message).toBe("A period of account can be 18 months at most (Companies Act 2006 s392).");
    expect(error.field).toBe("period");
  });

  test("refuses a period that is not dates in order", () => {
    expect(refusal(() => accountingPeriodsOf("2025-01-01", "2025-13-31")).message).toMatch(/must be dates/);
    expect(refusal(() => accountingPeriodsOf("2025-06-01", "2025-05-31")).message).toMatch(/cannot end before it starts/);
  });
});

describe("splitLongPeriodFigures", () => {
  test("gives each return its accounting period, its own figures and its share of the period of account", () => {
    const [first, second] = splitLongPeriodFigures(longFigures());
    expect([first.periodStart, first.periodEnd]).toEqual(["2025-01-01", "2025-12-31"]);
    expect([second.periodStart, second.periodEnd]).toEqual(["2026-01-01", "2026-03-31"]);
    expect(first.annualInvestmentAllowance).toBe(12000);
    expect(second.annualInvestmentAllowance).toBeUndefined();
    expect(second.mainPoolAllowances).toBe(363);
    expect(first.accountingPeriods).toBeUndefined();
    expect(first.periodOfAccount).toEqual({
      periodStart: "2025-01-01",
      periodEnd: "2026-03-31",
      days: 455,
      apportioned: { turnover: 200549, nonTradingLoanRelationshipCredits: 802, adjustedProfitBeforeCapitalAllowances: 101879 },
    });
    expect(second.periodOfAccount.apportioned).toEqual({
      turnover: 49451,
      nonTradingLoanRelationshipCredits: 198,
      adjustedProfitBeforeCapitalAllowances: 25121,
    });
  });

  test("gives the losses brought forward and the previous period's profits to the first return only", () => {
    const [first, second] = splitLongPeriodFigures(
      longFigures({
        lossesBroughtForward: 700,
        priorPeriodStart: "2024-01-01",
        priorPeriodTradeCarriedOn: true,
        priorPeriodTradeInUk: true,
        priorPeriodProfitsBeforeDonations: 3000,
        priorPeriodDonations: 100,
        priorPeriodAssociatedCompanies: 3,
        priorPeriodFrankedInvestmentIncome: 700,
      }),
    );
    expect(first).toMatchObject({
      lossesBroughtForward: 700,
      priorPeriodStart: "2024-01-01",
      priorPeriodTradeCarriedOn: true,
      priorPeriodTradeInUk: true,
      priorPeriodProfitsBeforeDonations: 3000,
      priorPeriodDonations: 100,
      priorPeriodAssociatedCompanies: 3,
      priorPeriodFrankedInvestmentIncome: 700,
    });
    expect(second.lossesBroughtForward).toBeUndefined();
    for (const field of [
      "priorPeriodStart",
      "priorPeriodTradeCarriedOn",
      "priorPeriodTradeInUk",
      "priorPeriodProfitsBeforeDonations",
      "priorPeriodDonations",
      "priorPeriodAssociatedCompanies",
      "priorPeriodFrankedInvestmentIncome",
    ])
      expect(second).not.toHaveProperty(field);
  });

  test("a period over 12 months with no accountingPeriods is refused", () => {
    const { accountingPeriods, ...withoutPeriods } = longFigures();
    expect(accountingPeriods).toHaveLength(2);
    const error = refusal(() => splitLongPeriodFigures(withoutPeriods));
    expect(error.message).toMatch(/longer than 12 months/);
    expect(error.field).toBe("accountingPeriods");
    expect(() => deriveBoth(withoutPeriods)).toThrow(/longer than 12 months/);
  });

  test("accountingPeriods on a period of 12 months or less is refused", () => {
    const error = refusal(() => splitLongPeriodFigures(longFigures({ periodEnd: "2025-12-31" })));
    expect(error.message).toBe("accountingPeriods are for a period of account longer than 12 months");
    expect(
      refusal(() => splitLongPeriodFigures({ ...longFigures({ periodEnd: "2025-12-31" }), accountingPeriods: undefined })).message,
    ).toBe("A period of account of 12 months or less files as one return");
  });

  test("a period of 18 months and a day is refused", () => {
    expect(refusal(() => deriveBoth(longFigures({ periodEnd: "2026-07-01" }))).message).toMatch(/18 months at most/);
  });

  test("refuses anything but two accounting periods of known per-period figures", () => {
    expect(refusal(() => splitLongPeriodFigures(longFigures({ accountingPeriods: [{}] }))).message).toMatch(/two accounting periods/);
    expect(refusal(() => splitLongPeriodFigures(longFigures({ accountingPeriods: [{}, "x"] }))).message).toMatch(/must be an object/);
    const wholePeriodField = refusal(() => splitLongPeriodFigures(longFigures({ accountingPeriods: [{ depreciation: 5 }, {}] })));
    expect(wholePeriodField.field).toBe("depreciation");
    expect(wholePeriodField.message).toMatch(/whole period of account/);
  });

  test("refuses a per-period figure typed for the whole period, and a working sheet", () => {
    for (const field of ACCOUNTING_PERIOD_FIELDS) {
      expect(refusal(() => splitLongPeriodFigures(longFigures({ [field]: 1 }))).field).toBe(field);
    }
    expect(refusal(() => splitLongPeriodFigures(longFigures({ workingSheet: { tradingProfit: 1, corporationTax: 1 } }))).field).toBe(
      "workingSheet",
    );
  });

  test("takes no donations paid in an accounting period that gives none", () => {
    const figures = longFigures();
    delete figures.accountingPeriods[0].donationsPaid;
    const [first] = deriveBoth(figures);
    expect(first.boxes[305]).toBeUndefined();
    expect(first.boxes[315]).toBe(88881);
  });
});

describe("deriveLongPeriodReturns, the 15-month period of account", () => {
  const [first, second] = deriveBoth(longFigures());

  test("return 1: the first 12 months, box by box", () => {
    expect(first.boxes).toEqual({
      1: "Long Period Example Ltd",
      2: "00000010",
      3: "8596148860",
      4: 0,
      30: "2025-01-01",
      35: "2025-12-31",
      50: "yes",
      85: "yes",
      145: 200549,
      155: 88079,
      165: 88079,
      170: 802,
      235: 88881,
      300: 88881,
      305: 2000,
      315: 86881,
      326: 0,
      329: "yes",
      330: 2024,
      335: 21423,
      340: 25,
      345: 5355.75,
      380: 2025,
      385: 65458,
      390: 25,
      395: 16364.5,
      430: 21720.25,
      435: 2446.79,
      440: 19273.46,
      475: 19273.46,
      510: 19273.46,
      525: 19273.46,
      528: 19273.46,
      600: 19273.46,
      690: 12000,
      705: 13800,
      975: "Alex Example",
      985: "Director",
    });
    expect(first.ct600a).toBeUndefined();
  });

  test("return 2: the last 90 days, box by box, with the loan's section 455 tax", () => {
    expect(second.boxes).toEqual({
      1: "Long Period Example Ltd",
      2: "00000010",
      3: "8596148860",
      4: 0,
      30: "2026-01-01",
      35: "2026-03-31",
      50: "yes",
      85: "yes",
      95: "yes",
      145: 49451,
      155: 24758,
      165: 24758,
      170: 198,
      235: 24956,
      300: 24956,
      315: 24956,
      326: 0,
      329: "yes",
      330: 2025,
      335: 24956,
      340: 25,
      345: 6239,
      430: 6239,
      435: 550.32,
      440: 5688.68,
      475: 5688.68,
      480: 5062.5,
      510: 10751.18,
      525: 10751.18,
      528: 10751.18,
      600: 10751.18,
      705: 363,
      975: "Alex Example",
      985: "Director",
    });
    expect(second.ct600a.taxChargeable).toBe(5062.5);
  });

  test("the computation lines run from the period of account to each accounting period", () => {
    expect(first.computationLines).toMatchObject({
      profitLossPerAccounts: 120000,
      nonTradingLoanRelationshipCredits: 1000,
      depreciation: 6000,
      donations: 2000,
      adjustedProfitBeforeAccountingPeriodAdjustments: 127000,
      timeApportionment: -25121,
      adjustedProfitBeforeCapitalAllowances: 101879,
      totalCapitalAllowances: 13800,
      adjustedProfit: 88079,
    });
    expect(second.computationLines).toMatchObject({
      adjustedProfitBeforeAccountingPeriodAdjustments: 127000,
      timeApportionment: -101879,
      adjustedProfitBeforeCapitalAllowances: 25121,
      totalCapitalAllowances: 363,
      adjustedProfit: 24758,
    });
  });

  test("each return names the period of account and its own period", () => {
    expect(first.periodOfAccount).toEqual({ periodStart: "2025-01-01", periodEnd: "2026-03-31", days: 455 });
    expect(second.periodOfAccount).toEqual(first.periodOfAccount);
    expect([first.periodStart, first.periodEnd, second.periodStart, second.periodEnd]).toEqual([
      "2025-01-01",
      "2025-12-31",
      "2026-01-01",
      "2026-03-31",
    ]);
  });

  test("the two returns' turnover, bank interest and profit add back to the period of account", () => {
    expect(first.boxes[145] + second.boxes[145]).toBe(250000);
    expect(first.boxes[170] + second.boxes[170]).toBe(1000);
    expect(
      first.computationLines.adjustedProfitBeforeCapitalAllowances + second.computationLines.adjustedProfitBeforeCapitalAllowances,
    ).toBe(127000);
  });

  test("the annual investment allowance of the 90-day return is limited to its days", () => {
    const figures = longFigures();
    figures.accountingPeriods[1].annualInvestmentAllowance = 246576;
    const error = refusal(() => deriveBoth(figures));
    expect(error.message).toBe("The annual investment allowance of a 90-day period can be 246,575 at most.");
    figures.accountingPeriods[1].annualInvestmentAllowance = 246575;
    expect(deriveBoth(figures)[1].boxes[690]).toBe(246575);
  });

  test("a return of 12 months or less is not changed by the long period code", () => {
    const { accountingPeriods, ...rest } = longFigures({ periodEnd: "2025-12-31" });
    expect(accountingPeriods).toHaveLength(2);
    const figures = { ...rest, ...accountingPeriods[0] };
    const { boxes } = deriveCt600FromFigures(figures, taxData(figures), { today: TODAY });
    expect(boxes[50]).toBeUndefined();
    expect(boxes[85]).toBeUndefined();
    expect(boxes[145]).toBe(250000);
  });
});

describe("deriveLongPeriodReturns, losses between the two returns", () => {
  // Return 2 claims 40,000 of allowances against a 25,121 profit: a trading loss of 14,879. Its interest of 198 takes the
  // first part of a claim, and 14,681 is left to carry back.
  function lossInSecondReturn(carriedBack, allowance = 40000) {
    const figures = longFigures();
    figures.accountingPeriods[1] = {
      associatedCompanies: 0,
      annualInvestmentAllowance: allowance,
      lossAgainstTotalProfits: 198,
      lossCarriedBack: carriedBack,
    };
    return figures;
  }

  test("a return 2 loss carried back sets boxes 275 and 280 in return 1", () => {
    const [first, second] = deriveBoth(lossInSecondReturn(14681));
    expect(first.boxes).toMatchObject({
      275: 14681,
      280: "yes",
      295: 14681,
      300: 74200,
      305: 2000,
      315: 72200,
      50: "yes",
      85: "yes",
    });
    expect(second.boxes[780]).toBe(14879);
    expect(second.boxes[315]).toBe(0);
    expect(second.carryBack).toMatchObject({
      amount: 14681,
      priorPeriodStart: "2025-01-01",
      priorPeriodEnd: "2025-12-31",
      boxes: { 275: 14681, 280: "yes" },
    });
  });

  test("the repayment is the difference in return 1's Corporation Tax", () => {
    const [first, second] = deriveBoth(lossInSecondReturn(14681));
    const [withoutClaim] = deriveBoth(longFigures());
    expect(first.boxes[440]).toBe(15383);
    expect(withoutClaim.boxes[440] - first.boxes[440]).toBeCloseTo(3890.46, 2);
    expect(second.carryBack.taxRepayable).toBe(3890.46);
  });

  test("the own working of return 1's tax is compared with the claim in, and not with the tax before it", () => {
    const withOwn = (own) => {
      const figures = lossInSecondReturn(14681);
      figures.accountingPeriods[0] = { ...figures.accountingPeriods[0], ownCorporationTax: own };
      return figures;
    };
    expect(deriveBoth(withOwn(15383))[0].boxes[440]).toBe(15383);
    const error = refusal(() => deriveBoth(withOwn(19273.46)));
    expect(error.message).toBe("The return's Corporation Tax 15383.00 disagrees with your own working's 19273.46");
    expect(error).toMatchObject({ field: "ownCorporationTax", part: 1 });
  });

  test("the own working of return 1's tax is compared when no loss is carried back, and a refusal names its return", () => {
    const figures = longFigures();
    figures.accountingPeriods[0].ownCorporationTax = 1;
    expect(refusal(() => deriveBoth(figures))).toMatchObject({ field: "ownCorporationTax", part: 1 });
    figures.accountingPeriods[0].ownCorporationTax = 19273.46;
    figures.accountingPeriods[1].ownCorporationTax = 1;
    expect(refusal(() => deriveBoth(figures))).toMatchObject({ field: "ownCorporationTax", part: 2 });
  });

  // Return 1's profits are 73,000 and return 2's loss of 50,000 leaves 23,000, which is taxed 4,370 at 19%.
  // In 2023, 90 days take 18,000 at 19%, 3,420. The other 275 take 55,000 at 25%, 13,750, less relief of
  // 3/200 x (250,000 x 275/366 - 55,000) = 1,992.62. The tax is 15,177.38.
  // In 2025 the tax is 73,000 at 25%, 18,250, less 3/200 x (250,000 - 73,000) = 2,655, which is 15,595.
  test.each([
    ["2023-01-01", "2024-06-30", 109400, 86400, 15177.38, 10807.38],
    ["2025-01-01", "2026-06-30", 109200, 86200, 15595, 11225],
  ])(
    "a return 2 that ends after 31 March carries its loss back: %s to %s",
    (periodStart, periodEnd, profit, allowance, taxBefore, repaid) => {
      const figures = longFigures({
        periodStart,
        periodEnd,
        profitAndLoss: { current: { turnover: profit, grossProfit: profit, operatingProfit: profit, profitBeforeTax: profit, profit } },
        nonTradingLoanRelationshipCredits: 0,
        depreciation: 0,
        donations: 0,
      });
      const periods = (lossCarriedBack) => [
        { associatedCompanies: 0 },
        { associatedCompanies: 0, annualInvestmentAllowance: allowance, lossCarriedBack },
      ];
      const [unclaimed] = deriveBoth({ ...figures, accountingPeriods: periods(0) });
      expect(unclaimed.boxes).toMatchObject({ 315: 73000, 440: taxBefore });
      const [first, second] = deriveBoth({ ...figures, accountingPeriods: periods(50000) });
      expect(first.boxes).toMatchObject({ 275: 50000, 280: "yes", 315: 23000, 440: 4370 });
      expect(second.carryBack.taxRepayable).toBe(repaid);
      expect([first.boxes[45], second.boxes[45]]).toEqual([undefined, "yes"]);
    },
  );

  test("return 2's loss goes back at return 1's associated companies", () => {
    const figures = lossInSecondReturn(14681);
    figures.accountingPeriods[0].associatedCompanies = 1;
    const unclaimed = structuredClone(figures);
    unclaimed.accountingPeriods[1].lossCarriedBack = 0;
    const [first, second] = deriveBoth(figures);
    expect(first.boxes[275]).toBe(14681);
    expect(second.carryBack.taxRepayable).toBeCloseTo(deriveBoth(unclaimed)[0].boxes[440] - first.boxes[440], 2);
  });

  test("the loss left after the carry-back is carried forward", () => {
    const [, second] = deriveBoth(lossInSecondReturn(88881, 150000));
    expect(second.losses).toMatchObject({
      arising: 124879,
      carriedBack: 88881,
      carriedForwardFromPeriod: 35800,
      totalCarriedForward: 35800,
    });
  });

  test("return 1's loss carried forward is return 2's loss brought forward", () => {
    const figures = longFigures();
    figures.accountingPeriods[0] = { associatedCompanies: 0, annualInvestmentAllowance: 150000 };
    const [first, second] = deriveBoth(figures);
    expect(first.losses.totalCarriedForward).toBe(48121);
    expect(first.boxes[780]).toBe(48121);
    expect(second.losses.broughtForward).toBe(48121);
    expect(second.boxes[160]).toBe(24758);
    expect(second.losses.totalCarriedForward).toBe(23363);
  });

  test("a loss carried back takes return 1's profits before its donations, which then have none to come off", () => {
    const [first, second] = deriveBoth(lossInSecondReturn(88881, 150000));
    expect(first.boxes).toMatchObject({ 275: 88881, 300: 0, 315: 0, 440: 0 });
    expect(first.boxes[305]).toBeUndefined();
    expect(second.carryBack.taxRepayable).toBe(19273.46);
  });

  test("a loss carried back is refused when it is more than return 1's profits", () => {
    const error = refusal(() => deriveBoth(lossInSecondReturn(88882, 150000)));
    expect(error.message).toBe("The loss carried back 88882 is more than the previous period's profits 88881");
  });

  test("a loss carried back is refused when it is a part of what return 1's profits allow", () => {
    const error = refusal(() => deriveBoth(lossInSecondReturn(10000)));
    expect(error.message).toContain(
      "as much of the trading loss as the previous period's profits allow, 14681, and not a part of it, 10000",
    );
  });

  test("a loss carried back is refused when it is more than the loss left after claims in the period", () => {
    const error = refusal(() => deriveBoth(lossInSecondReturn(14682)));
    expect(error.field).toBe("lossCarriedBack");
  });
});
