// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/test-helpers/companiesHouseAccountsBodies.js
// The request bodies of POST /api/v1/companies-house/accounts that its tests change one field at a time.

export function buildAccountsBody(overrides = {}) {
  return {
    companyNumber: "00000001",
    companyName: "SIMULATOR EXAMPLE COMPANY LIMITED",
    registeredOffice: { addressLine1: "1 Test Street", cityOrTown: "London", postalCode: "EC1A 1AA" },
    companyAuthCode: "AB12CD",
    periodStart: "2025-01-01",
    periodEnd: "2025-12-31",
    balanceSheet: {
      currentYear: {
        fixedAssets: 1000,
        currentAssets: 5000,
        creditorsWithinOneYear: 2000,
        creditorsAfterOneYear: 0,
        calledUpShareCapital: 100,
        profitAndLossAccount: 3900,
        capitalAndReserves: 4000,
      },
      priorYear: {
        fixedAssets: 900,
        currentAssets: 3500,
        creditorsWithinOneYear: 1500,
        creditorsAfterOneYear: 0,
        calledUpShareCapital: 100,
        profitAndLossAccount: 2800,
        capitalAndReserves: 2900,
      },
    },
    averageEmployees: 2,
    director: { name: "Jo Director", dateApproved: "2026-01-15" },
    statementsAccepted: {
      section477Exemption: true,
      membersNotRequiredAudit: true,
      directorsResponsibilities: true,
      microEntityProvisions: true,
    },
    goingConcernBasis: "going-concern",
    ...overrides,
  };
}

export function buildDormantBody(overrides = {}) {
  const body = buildAccountsBody({
    dormant: true,
    dormantTradingStatus: "noLongerTrading",
    shareClass: "ordinaryShares",
    nominalValue: 1,
    ...overrides,
  });
  body.balanceSheet.currentYear.profitAndLossAccount = body.balanceSheet.priorYear.profitAndLossAccount;
  body.balanceSheet.currentYear.capitalAndReserves = body.balanceSheet.priorYear.capitalAndReserves;
  body.balanceSheet.currentYear.fixedAssets = body.balanceSheet.priorYear.fixedAssets;
  body.balanceSheet.currentYear.currentAssets = body.balanceSheet.priorYear.currentAssets;
  body.balanceSheet.currentYear.creditorsWithinOneYear = body.balanceSheet.priorYear.creditorsWithinOneYear;
  return body;
}

export function buildSmallCompanyBody(overrides = {}, smallOverrides = {}) {
  return buildAccountsBody({
    balanceSheet: undefined,
    statementsAccepted: {
      section477Exemption: true,
      membersNotRequiredAudit: true,
      directorsResponsibilities: true,
      smallCompaniesRegime: true,
    },
    goingConcernBasis: undefined,
    smallCompany: {
      principalActivity: "Software consultancy",
      accountingPolicies: "Historical cost convention.",
      goingConcernBasis: "going-concern",
      directors: ["Jo Director"],
      // The company's first accounts, so they have no prior year.
      dateOfIncorporation: "2025-01-01",
      balanceSheet: {
        currentYear: {
          fixedAssets: 1000,
          stocks: 500,
          debtors: 2500,
          cashAtBank: 2000,
          tradeCreditors: 1000,
          corporationTax: 700,
          otherCreditors: 300,
          creditorsAfterOneYear: 0,
          calledUpShareCapital: 100,
          profitAndLossAccount: 3900,
          capitalAndReserves: 4000,
        },
      },
      profitAndLoss: {
        currentYear: {
          turnover: 20000,
          costOfSales: 5000,
          grossProfit: 15000,
          administrativeExpenses: 12000,
          operatingProfit: 3000,
          interestReceivable: 0,
          profitBeforeTax: 3000,
          tax: 600,
          profit: 2400,
        },
      },
      ...smallOverrides,
    },
    ...overrides,
  });
}
