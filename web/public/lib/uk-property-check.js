// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/uk-property-check.js
// The check page of the UK property update, amendment, annual submission and year-end adjustments: it hands the
// figures the form sends to itsa-check-page.js, with the record each came from (uk-property-records.js), and
// brings the form back as it was when HMRC's sign-in was left without an answer.

import { labelOf, openCheckPage as openCheck } from "./itsa-check-page.js";

export { buildingClaims, labelOf } from "./itsa-check-page.js";
export { adjustmentEndsText } from "./self-employment-check.js";

// page-chrome.js gives the text in the reader's language; without it the English stands.
const siteText = (id, english) => (globalThis.siteText ? globalThis.siteText(id, english) : english);

const TYPED = { rentARoomAmountClaimed: "claim", residentialFinancialCostsCarriedForward: "other", propertyIncomeAllowance: "claim" };

/** One row of the check page for a figure of the form, by its field. */
export function figureOf({ id, amount }) {
  const label = labelOf(id);
  if (TYPED[id]) return { label, amount, typed: TYPED[id], fieldId: id };
  return { label, amount, source: window.ukPropertyRecords.sourceOf(id) };
}

/** The changes of a year-end adjustment, by field, each from the journals of the year. */
export function adjustmentSections(changes) {
  const source = siteText("itsa.se-source-journals", "The year's journals in your DIYA-GL book");
  const figures = changes.map(({ id, amount }) => ({ label: labelOf(id), amount, source }));
  return [{ title: siteText("itsa.se-check-changes", "The changes to HMRC's figures"), figures }];
}

/**
 * Opens the check page over the form. A summary confirmed as it stands takes no figure from the records,
 * so its check page names none.
 * @param {object} check - as showItsaCheckPage takes it, without records
 * @param {string} openerId - the button that opened it, which takes the focus back
 */
export function openCheckPage(check, openerId) {
  const fromRecords = check.nothingToAdjust
    ? {}
    : { businessName: window.ukPropertyRecords.businessOfFill(), records: window.ukPropertyRecords.recordsOfFill() };
  openCheck({ ...check, filing: { ...check.filing, businessName: fromRecords.businessName }, records: fromRecords.records }, openerId);
}
