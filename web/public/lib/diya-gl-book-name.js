// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/diya-gl-book-name.js
// A person can name a DIYA-GL book's file "Holt Carpentry DIYA-GL book". A sentence that also calls it a
// DIYA-GL book then says the words twice.

/**
 * Whether a book's name says that it is a DIYA-GL book, in English or in Welsh.
 * @param {string} [name]
 * @returns {boolean}
 */
export function saysDiyaGlBook(name) {
  return /DIYA-GL book|llyfr DIYA-GL/i.test(name ?? "");
}

// The files that a DIYA-GL book is read from. A business's name can hold a full stop ("J. Smith Ltd"), so
// only these endings are taken off.
const BOOK_FILE_ENDING = /(\.diya-gl)?(\.(zip|json|xlsx|xls))?$/i;

/**
 * The file name of a downloaded DIYA-GL book, from the file or the business that names it.
 * @param {string} [name]
 * @returns {string}
 */
export function bookDownloadName(name) {
  return `${(name ?? "").replace(BOOK_FILE_ENDING, "") || "book"}.diya-gl.json`;
}
