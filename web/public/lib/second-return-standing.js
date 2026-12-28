// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/second-return-standing.js
// How each of the two returns of a long period of account stands, from what the receipts route lists, for the filing's page
// and the form.

const CT_RETURN_KIND = "company-tax-return";
export const RECEIPT_ROUTE = "/api/v1/hmrc/receipt";

/**
 * The form's address that sends one of the two returns alone, from the receipt name of the other, which HMRC accepted.
 * @param {1|2} part - the return to send
 * @param {string} receiptName
 * @param {string} [clientId]
 */
export function loneReturnHref(part, receiptName, clientId) {
  return `fileCompanyTaxReturn.html?${new URLSearchParams({ [part === 1 ? "first" : "second"]: receiptName, ...(clientId ? { clientId } : {}) })}`;
}

/**
 * Where one of the two returns of a filing stands, from what the receipts route lists. A return that HMRC can hold goes
 * before a refused one, because a second send of it is the worst outcome.
 * @param {1|2} part
 * @param {string} filingId - the filing id that both returns share
 * @param {{receipts?: object[], companyTaxReturnsInProgress?: object[]}} listed - the receipts are newest first
 * @returns {{other: object|null, state: "accepted"|"waiting"|"no-answer"|"refused"|"not-sent", entry: object|null}} the newest
 *   receipt of the other return, which an amendment can have replaced, and the entry that gives this one its state
 */
export function standingOfReturn(part, filingId, { receipts = [], companyTaxReturnsInProgress = [] }) {
  const ofFiling = (wanted) => (entry) => entry.longPeriod?.filingId === filingId && entry.longPeriod.part === wanted;
  const accepted = receipts.filter(({ kind }) => kind === CT_RETURN_KIND);
  const other = accepted.find(ofFiling(3 - part)) ?? null;
  const own = accepted.find(ofFiling(part));
  if (own) return { other, state: "accepted", entry: own };
  const sent = companyTaxReturnsInProgress
    .filter(ofFiling(part))
    .sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)));
  for (const [state, status] of [
    ["waiting", "pending"],
    ["no-answer", "no-answer"],
    ["refused", "rejected"],
  ]) {
    const entry = sent.find((ctReturn) => ctReturn.status === status);
    if (entry) return { other, state, entry };
  }
  return { other, state: "not-sent", entry: null };
}

const listPath = (clientId) => (clientId ? `${RECEIPT_ROUTE}?clientId=${encodeURIComponent(clientId)}` : RECEIPT_ROUTE);

/** A route's JSON answer, or null when it does not answer. */
export async function readJson(path) {
  const response = await window.fetchWithIdToken(path, {});
  return response.ok ? response.json() : null;
}

/** What the receipts route lists for the reader, or for one of a practice's clients; null when it does not answer. */
export const listedReturns = (clientId) => readJson(listPath(clientId));
