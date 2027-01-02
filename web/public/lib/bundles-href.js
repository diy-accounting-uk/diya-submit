// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/bundles-href.js
// The address of the Bundles page for a link on a failure message, with the way back to the form it stands on.

const FORM_DIRECTORY = /^\/(?:cy\/)?((?:hmrc\/vat|hmrc\/itsa|companies-house)\/[^/]+\.html)$/;

// Pages of those directories that need no bundle, or that hold no form.
const PAGES_WITHOUT_A_WAY_BACK = new Set([
  "companies-house/changeRegisteredEmail.html",
  "companies-house/changeRegisteredOffice.html",
  "companies-house/companySearch.html",
  "companies-house/filingCallback.html",
  "companies-house/filings.html",
  "companies-house/mcpCodes.html",
  "companies-house/watchList.html",
]);

// The one page whose query is an answer that the way back keeps, as the catalogue lists it: the return for HMRC alone.
const TAX_RETURN = /^\/(?:cy\/)?companies-house\/fileCompanyTaxReturn\.html$/;

/**
 * The address of a form for a way back: its path, and the answer sendTo=hmrc of the Company Tax Return. Nothing else of
 * the query, because a query can hold a VAT number or a National Insurance number.
 * @param {string} pathname
 * @param {string} search
 * @returns {string}
 */
export function wayBackTo(pathname, search) {
  const isForHmrcAlone = TAX_RETURN.test(pathname) && new URLSearchParams(search).get("sendTo") === "hmrc";
  return isForHmrcAlone ? `${pathname}?sendTo=hmrc` : pathname;
}

/**
 * The Bundles page's address, its Welsh copy for a reader of Welsh. From a form that needs a bundle it carries the form's address as next,
 * as wayBackTo gives it, so the Bundles page can offer the way back.
 * @param {string} [pathname] - the page the link stands on
 * @param {string} [search] - its query
 * @returns {string}
 */
export function bundlesHref(pathname = globalThis.location?.pathname ?? "", search = globalThis.location?.search ?? "") {
  const bundles = globalThis.siteLanguage?.chrome?.() === "cy" ? "/cy/bundles.html" : "/bundles.html";
  const page = FORM_DIRECTORY.exec(pathname)?.[1];
  if (!page || PAGES_WITHOUT_A_WAY_BACK.has(page)) return bundles;
  return `${bundles}?${new URLSearchParams({ next: wayBackTo(pathname, search) })}`;
}
