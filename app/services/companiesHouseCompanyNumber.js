// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/services/companiesHouseCompanyNumber.js
// The XML Gateway takes a company number in two elements: CompanyNumber, an integer, and CompanyType, the letters before it
// (FormSubmission-v2-11.xsd, CompanyData-v3-6.xsd and PaymentPeriods-v1-0.xsd).

import { http400BadRequestResponse } from "../lib/httpResponseHelper.js";

export const GATEWAY_COMPANY_TYPES = Object.freeze(["EW", "SC", "NI", "R", "OC", "SO", "NC"]);

export const COMPANY_KIND_NOT_TAKEN_REASON = "company-kind-not-taken-from-software";

/**
 * A company number as the gateway's schemas take it. The digits keep their leading zeros.
 * @param {string} companyNumber - normalised: eight upper-case letters and digits
 * @returns {{digits: string, companyType?: string}|null} companyType only where the number has letters; null when the
 *   schemas list no type for its letters, so the gateway takes no filing for the company
 */
export function gatewayCompanyNumber(companyNumber) {
  const [, letters, digits] = /^([A-Z]*)(\d+)$/.exec(companyNumber) ?? [];
  if (digits === undefined) return null;
  if (!letters) return { digits };
  return GATEWAY_COMPANY_TYPES.includes(letters) ? { digits, companyType: letters } : null;
}

/**
 * The refusal of a request for a company whose filings the gateway does not take, or undefined.
 * @param {{request: object, headers: object, companyNumber: string}} filing
 * @returns {object|undefined} an HTTP response
 */
export function refuseCompanyKindNotTaken({ request, headers, companyNumber }) {
  if (gatewayCompanyNumber(companyNumber)) return undefined;
  return http400BadRequestResponse({
    request,
    headers: { ...headers },
    message: `Companies House does not take this filing from software for the kind of company that ${companyNumber} is. Nothing was sent, and no token was used.`,
    error: { reason: COMPANY_KIND_NOT_TAKEN_REASON, companyNumber },
  });
}
