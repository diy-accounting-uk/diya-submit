// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/later-format.js
// What a page says of a DIYA-GL book in a format later than its books bundle reads. The bundle refuses such a book
// with an error that it does not export, so the error is known by its name. Its own words are English, and name a
// package that a reader of a page does not have.

const siteText = (id, english, values) =>
  globalThis.siteText ? globalThis.siteText(id, english, values) : english.replace(/\{(\w+)\}/g, (whole, name) => values?.[name] ?? whole);

export const isLaterFormatError = (error) => error?.name === "LaterFormatError";

/** What the person can do about a book in a later format. */
export const laterFormatText = () =>
  siteText(
    "books.later-format",
    "This DIYA-GL book was made with a newer version of DIYA-GL than this page reads. Reload the page and open the book again. If this message shows again, write to support@diyaccounting.co.uk",
  );

const UNKNOWN_FILE = {
  "company": () =>
    siteText(
      "books.unknown-company",
      "This is not one of our spreadsheets. This form reads our Company package, a DIYA-GL book and an iXBRL accounts file.",
    ),
  "vat": () =>
    siteText(
      "books.unknown-vat",
      "This is not one of our spreadsheets. This form reads our Company, Self Employed, Basic Sole Trader and Taxi Driver packages, and DIYA-GL books.",
    ),
  "sole-trader": () =>
    siteText(
      "books.unknown-sole-trader",
      "This is not one of our spreadsheets. This form reads our Self Employed, Basic Sole Trader and Taxi Driver packages, and DIYA-GL books.",
    ),
  "page": () =>
    siteText(
      "books.unknown",
      "This is not one of our spreadsheets. This page reads our Company, Self Employed, Basic Sole Trader and Taxi Driver packages, and DIYA-GL books.",
    ),
};

/**
 * Why a file was not read, in the reader's language for a book in a later format, for one workbook of a package
 * and for a file that is none of ours.
 * @param {Error} error - what the books bundle threw
 * @param {string} [reads] - the files that the form takes: "company", "vat" or "sole-trader"; a page that takes them all gives none
 * @returns {string}
 */
export function notReadReason(error, reads) {
  if (isLaterFormatError(error)) return laterFormatText();
  if (error?.name === "UnknownBookSourceError") return (UNKNOWN_FILE[reads] ?? UNKNOWN_FILE.page)();
  if (error?.name === "PackagePartError") {
    return siteText(
      "books.package-part",
      "This file is one workbook of a package. Put all the workbooks of the package in one zip file, and choose that file.",
    );
  }
  return error.message;
}
