// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaSentRequests.js
// Every request that an Income Tax page sends to HMRC after the person's sign-in, as the page holds it until then.

export const HMRC_SCOPE = "write:self-assessment read:self-assessment read:self-assessment-assist write:self-assessment-assist";
export const BUSINESS = { nino: "QQ123456C", businessId: "XAIS12345678901", taxYear: "2024-25" };
const SUBMISSION_ID = "4557ecb5-fd32-48cc-81f5-e6acd1099f3c";
const PROPERTY = { ukNonFhlProperty: { income: { periodAmount: 1000 }, expenses: {} } };
export const YEAR = { nino: BUSINESS.nino, taxYear: BUSINESS.taxYear };
const ACCOUNTING_PERIOD = { accountingPeriodStartDate: "2024-04-06", accountingPeriodEndDate: "2025-04-05" };
const ANNUAL = { annualDetails: { ...BUSINESS, adjustments: {}, allowances: { annualInvestmentAllowance: 100 } } };
const FOREIGN_PERIOD = { ...BUSINESS, foreignNonFhlProperty: [{ countryCode: "ESP", income: { rentIncome: { rentAmount: 1000 } } }] };
const TRIGGER = { taxYear: BUSINESS.taxYear, triggerDetails: { ...BUSINESS, ...ACCOUNTING_PERIOD } };
const ADJUST = { adjustDetails: { ...BUSINESS, calculationId: SUBMISSION_ID, zeroAdjustments: true } };
const RELIEFS_PARTS = { heldBenefits: null, unreadParts: [], form: [] };
const SUMMARY_FILES_NOTHING = "This request files nothing, so you can make it again.";
const ONE_ADJUSTMENT = "HMRC takes one adjustment to a summary and refuses a second, so you can send it again.";
export const SHOWN_IN_RECEIPTS = "If HMRC takes it after this page stops waiting, your receipts show it.";

const DATES_PUT_BACK = ["#accountingPeriodStartDate", "2024-04-06"];

// Each request that a page holds while the person signs in to HMRC, and sends when they come back.
// putBack is a field that has its value again when the page takes the request away.
export const REQUESTS = [
  {
    pageName: "selfEmploymentPeriod",
    pendingKey: "pendingSelfEmploymentPeriodRequest",
    pending: {
      periodData: {
        ...BUSINESS,
        periodStartDate: "2024-04-06",
        periodEndDate: "2024-07-05",
        periodIncome: { turnover: 1000, other: 0 },
        periodExpenses: {},
        periodDisallowableExpenses: {},
      },
    },
  },
  {
    pageName: "selfEmploymentPeriodAmend",
    pendingKey: "pendingSelfEmploymentPeriodAmendRequest",
    pending: {
      amendData: { ...BUSINESS, periodId: "2024-04-06_2024-07-05", periodIncome: { turnover: 1000, other: 0 }, periodExpenses: {} },
    },
  },
  {
    pageName: "ukPropertyPeriod",
    pendingKey: "pendingUkPropertyPeriodRequest",
    pending: { periodData: { ...BUSINESS, fromDate: "2024-04-06", toDate: "2024-07-05", ...PROPERTY } },
  },
  {
    pageName: "ukPropertyPeriodAmend",
    pendingKey: "pendingUkPropertyPeriodAmendRequest",
    pending: { amendData: { ...BUSINESS, submissionId: SUBMISSION_ID, ...PROPERTY } },
  },
  {
    pageName: "adjustments",
    step: "summary",
    pendingKey: "pendingBsasTriggerRequest",
    pending: TRIGGER,
    putBack: DATES_PUT_BACK,
    shownIn: SUMMARY_FILES_NOTHING,
  },
  { pageName: "adjustments", step: "adjustment", pendingKey: "pendingBsasAdjustRequest", pending: ADJUST, shownIn: ONE_ADJUSTMENT },
  {
    pageName: "ukPropertyAdjustments",
    step: "summary",
    pendingKey: "pendingUkPropertyBsasTriggerRequest",
    pending: TRIGGER,
    putBack: DATES_PUT_BACK,
    shownIn: SUMMARY_FILES_NOTHING,
  },
  {
    pageName: "ukPropertyAdjustments",
    step: "adjustment",
    pendingKey: "pendingUkPropertyBsasAdjustRequest",
    pending: ADJUST,
    shownIn: ONE_ADJUSTMENT,
  },
  {
    pageName: "foreignPropertyDetails",
    pendingKey: "pendingForeignPropertyDetailsRequest",
    pending: { action: "save", criteria: BUSINESS, property: { propertyName: "Casa Verde", countryCode: "ESP" }, listed: [] },
    putBack: ["#propertyName", "Casa Verde"],
    shownIn: "A property has no receipt. Load your properties again: the list shows it when HMRC has it.",
  },
  { pageName: "annualSubmission", pendingKey: "pendingAnnualSaveRequest", pending: ANNUAL },
  { pageName: "ukPropertyAnnualSubmission", pendingKey: "pendingUkPropertyAnnualSaveRequest", pending: ANNUAL },
  {
    pageName: "foreignPropertyAnnualSubmission",
    pendingKey: "pendingForeignPropertyAnnualRequest",
    pending: { action: "save", criteria: BUSINESS, ...ANNUAL },
  },
  {
    pageName: "finalDeclaration",
    pendingKey: "pendingFinalDeclarationSubmitRequest",
    pending: {
      declarationDetails: { ...YEAR, calculationId: SUBMISSION_ID, calculationType: "final-declaration", totalIncomeTaxAndNicsDue: 100 },
    },
  },
  {
    pageName: "lossesAndClaims",
    pendingKey: "pendingLossesSaveRequest",
    pending: { lossesDetails: { ...BUSINESS, typeOfBusiness: "self-employment", losses: { broughtForwardLosses: 100 }, claims: {} } },
    putBack: ["#broughtForwardLosses", "100"],
  },
  {
    pageName: "taxLiabilityAdjustments",
    pendingKey: "pendingAdjustmentsSaveRequest",
    pending: { adjustmentsDetails: { ...YEAR, carryBackLossesDecrease: { incomeTax: 100 } } },
    putBack: ["#incomeTax", "100"],
  },
  {
    pageName: "taxCalculation",
    pendingKey: "pendingCalculationTriggerRequest",
    pending: { calculationDetails: { ...YEAR, calculationType: "in-year" } },
    putBack: ["#calculationType", "in-year"],
    shownIn: SUMMARY_FILES_NOTHING,
  },
  {
    pageName: "reliefs",
    step: "new state benefit",
    pendingKey: "pendingReliefsAction",
    pending: {
      type: "add-benefit",
      ...YEAR,
      benefitType: "jobSeekersAllowance",
      startDate: "2024-05-01",
      endDate: "2024-08-01",
      parts: RELIEFS_PARTS,
    },
  },
  {
    pageName: "reliefs",
    step: "deletion",
    pendingKey: "pendingReliefsAction",
    pending: { type: "delete-gift-aid", ...YEAR, parts: RELIEFS_PARTS },
    shownIn: "A deletion has no receipt. Load the tax year again: what HMRC has deleted is no longer there.",
  },
  {
    pageName: "income",
    pendingKey: "pendingIncomeRequest",
    pending: {
      action: "addEmployment",
      detail: { employerName: "Harbour Lane Joinery Ltd", startDate: "2024-05-01", occupationalPension: false },
      loaded: YEAR,
    },
  },
  {
    pageName: "cisDeductions",
    pendingKey: "pendingCisRequest",
    pending: {
      action: "send",
      detail: { contractorName: "Quay Build Ltd", employerRef: "123/AB56797", periodData: [] },
      loaded: YEAR,
    },
  },
  {
    pageName: "foreignPropertyAdjustments",
    step: "summary",
    pendingKey: "pendingForeignPropertyBsasRequest",
    pending: { action: "trigger", criteria: { ...BUSINESS, ...ACCOUNTING_PERIOD } },
    putBack: DATES_PUT_BACK,
    shownIn: SUMMARY_FILES_NOTHING,
  },
  {
    pageName: "foreignPropertyAdjustments",
    step: "adjustment",
    pendingKey: "pendingForeignPropertyBsasRequest",
    pending: { action: "adjust", ...ADJUST },
    shownIn: ONE_ADJUSTMENT,
  },
  {
    pageName: "foreignPropertyPeriod",
    pendingKey: "pendingForeignPropertyPeriodRequest",
    pending: { action: "submit", criteria: BUSINESS, period: { ...FOREIGN_PERIOD, fromDate: "2024-04-06", toDate: "2024-07-05" } },
  },
  {
    pageName: "foreignPropertyPeriodAmend",
    pendingKey: "pendingForeignPropertyPeriodAmendRequest",
    pending: { action: "submit", criteria: BUSINESS, period: { ...FOREIGN_PERIOD, submissionId: SUBMISSION_ID } },
  },
];
