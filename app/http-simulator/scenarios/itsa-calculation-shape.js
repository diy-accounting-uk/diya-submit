// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/http-simulator/scenarios/itsa-calculation-shape.js
// The parts of an Individual Calculations v8.0 retrieve body that every calculation carries, in
// the shape HMRC's definition gives for the tax year asked for.

// HMRC's 2025-26 definition took the two final declaration flags out of the metadata and let
// calculationType carry the type the calculation was triggered with. Before it, a calculation that
// is not yet declared is always in-year, and intentToSubmitFinalDeclaration tells the two apart.
const FIRST_YEAR_WITHOUT_DECLARATION_FLAGS = 2025;

export const startYearOf = (taxYear) => Number(String(taxYear).split("-")[0]);

/** The first and last day of a tax year, such as 2026-27. */
export function taxYearPeriod(taxYear) {
  const startYear = startYearOf(taxYear);
  return { from: `${startYear}-04-06`, to: `${startYear + 1}-04-05` };
}

/**
 * @param {Object} request
 * @param {string} request.calculationId
 * @param {string} request.taxYear - such as 2026-27
 * @param {string} request.calculationType - in-year, intent-to-finalise or intent-to-amend
 * @param {string} request.calculationTimestamp
 * @returns {Object} the metadata section
 */
export function calculationMetadata({ calculationId, taxYear, calculationType, calculationTimestamp }) {
  const { from, to } = taxYearPeriod(taxYear);
  const typeFields =
    startYearOf(taxYear) >= FIRST_YEAR_WITHOUT_DECLARATION_FLAGS
      ? { calculationType }
      : {
          calculationType: "in-year",
          intentToSubmitFinalDeclaration: calculationType === "intent-to-finalise",
          finalDeclaration: false,
        };
  return {
    calculationId,
    taxYear,
    requestedBy: "customer",
    calculationReason: "customer-request",
    ...typeFields,
    calculationTimestamp,
    periodFrom: from,
    periodTo: to,
  };
}

/**
 * One self-employment entry of inputs.incomeSources.businessIncomeSources.
 * @param {Object} business
 * @param {string} business.businessId
 * @param {string} [business.tradingName]
 * @param {string} business.taxYear
 * @param {string} business.latestReceivedDateTime
 * @param {string} [business.latestPeriodEndDate] - the last day of the tax year when absent
 * @returns {Object}
 */
export function selfEmploymentIncomeSource({ businessId, tradingName, taxYear, latestReceivedDateTime, latestPeriodEndDate }) {
  const { from, to } = taxYearPeriod(taxYear);
  return {
    incomeSourceId: businessId,
    incomeSourceType: "self-employment",
    ...(tradingName ? { incomeSourceName: tradingName } : {}),
    accountingPeriodStartDate: from,
    accountingPeriodEndDate: to,
    source: "MTD-SA",
    latestPeriodEndDate: latestPeriodEndDate ?? to,
    latestReceivedDateTime,
  };
}
