// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/later-format.js
// What a page says of a file that it does not read, and of a DIYA-GL book that needs more than its books bundle can work
// out. The bundle refuses each with an error that it does not export, so the error is known by its name. Its own words are
// English, and some name a package that a reader of a page does not have.

import { siteText } from "./engine-words.js";
import { longDateText } from "./long-period.js";
import { tenLines } from "./ten-lines.js";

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

const ENGLISH_MONTHS = "January February March April May June July August September October November December".split(" ");

// A day of the package's English words, "31 March 2026", in the reader's language.
function dayOfWords(words) {
  const [day, month, year] = words.split(" ");
  return longDateText(`${year}-${String(ENGLISH_MONTHS.indexOf(month) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`);
}

const OLDER = /^This is one of our older packages: (?<product>[A-Z][A-Za-z ]*?)(?:, year to (?<day>\d+ [A-Z][a-z]+ \d{4}))?\./;
function olderPackageText({ message }, reads) {
  const { product, day } = OLDER.exec(message).groups;
  const values = { package: product, day: day && dayOfWords(day) };
  const named = day
    ? siteText("books.older-package-year", "This is one of our older packages: {package}, year to {day}.", values)
    : siteText("books.older-package", "This is one of our older packages: {package}.", values);
  const next = siteText(
    "books.older-package-next",
    "Your file is fine. We do not read this one yet. Send the zip to support@diyaccounting.co.uk and we will tell you when we do.",
  );
  // The company forms alone take a figure that a person types.
  const typed = reads === "company" ? [siteText("books.older-package-type", "Or type your figures in the form.")] : [];
  return [named, next, ...typed].join(" ");
}

const FILE_GONE = /^(?<file>\S+) is not in this zip\. Put all the workbooks/;
const CHANGED = /^This is our (?<product>[A-Z][A-Za-z ]*?) package(?: for the year to \d+ [A-Z][a-z]+ \d{4})?, but /;
const SHEET_GONE = /, but the sheet "(?<sheet>[^"]*)" is not in (?<file>\S+)\. /;
const HEADING_CHANGED = /, but the heading in cell (?<cell>[A-Z]+\d+) of the sheet "(?<sheet>[^"]*)"(?: in (?<file>\S+))? is not ours: /;
const HEADING = /expected header "(?<heading>[^"]*)"/;
function changedPackageText({ message }) {
  const gone = FILE_GONE.exec(message);
  if (gone) {
    return siteText("books.changed-file", "{file} is not in this zip. Put all the workbooks of the package in one zip and load it again.", {
      file: gone.groups.file,
    });
  }
  const values = { package: CHANGED.exec(message).groups.product };
  const sheet = SHEET_GONE.exec(message)?.groups;
  if (sheet?.file === "it") {
    return siteText(
      "books.changed-sheet-of-file",
      "This is our {package} package, but it has no sheet “{sheet}”. If you renamed the sheet, name it “{sheet}” again, save, and load the file again. If you deleted it, load a copy of the file from before that.",
      { ...values, ...sheet },
    );
  }
  if (sheet) {
    return siteText(
      "books.changed-sheet",
      "This is our {package} package, but the sheet “{sheet}” is not in {file}. If you renamed the sheet, name it “{sheet}” again, save, and load the zip again. If you deleted it, load a copy of the zip from before that.",
      { ...values, ...sheet },
    );
  }
  const changed = { ...values, ...HEADING_CHANGED.exec(message).groups, ...HEADING.exec(message).groups };
  return changed.file
    ? siteText(
        "books.changed-heading",
        "This is our {package} package, but the heading in cell {cell} of the sheet “{sheet}” in {file} is not ours. Put back “{heading}”, save, and load the zip again.",
        changed,
      )
    : siteText(
        "books.changed-heading-of-file",
        "This is our {package} package, but the heading in cell {cell} of the sheet “{sheet}” is not ours. Put back “{heading}”, save, and load the file again.",
        changed,
      );
}

const RENAMED = /^(?<file>\S+) is not in this zip, and (?<names>".*") (?:is|are)\. Give (?<which>it|the right one) the name /;
function renamedFilesText({ message }) {
  const { file, names: quoted, which } = RENAMED.exec(message).groups;
  const values = { file, names: [...quoted.matchAll(/"([^"]*)"/g)].map(([, name]) => `“${name}”`).join(", ") };
  return which === "it"
    ? siteText(
        "books.renamed-file",
        "{file} is not in this zip, and {names} is there in its place. Give it the name {file}, put all the workbooks in one zip, and load it again.",
        values,
      )
    : siteText(
        "books.renamed-files",
        "{file} is not in this zip, and these are there in its place: {names}. Give the right one the name {file}, put all the workbooks in one zip, and load it again.",
        values,
      );
}

const FIRST_NAME = /"([^"]*)"/;
const REFUSED = {
  LaterFormatError: () => laterFormatText(),
  UnknownNeedError: (error) => unknownNeedText(error),
  UnknownBookSourceError: (_error, reads) => (UNKNOWN_FILE[reads] ?? UNKNOWN_FILE.page)(),
  PackagePartError: () =>
    siteText(
      "books.package-part",
      "This file is one workbook of a package. Put all the workbooks of the package in one zip file, and choose that file.",
    ),
  OlderPackageError: olderPackageText,
  ChangedPackageError: changedPackageText,
  RenamedFilesError: renamedFilesText,
  UnreadableWorkbookError: ({ message }) =>
    siteText(
      "books.unreadable-workbook",
      "“{file}” does not open. It has a password, or it is damaged. Open it in your spreadsheet program, take the password off, save it, and load the zip again.",
      { file: FIRST_NAME.exec(message)[1] },
    ),
  InvalidDiyaGlBookError: () =>
    siteText(
      "books.invalid-book",
      "This DIYA-GL book is not in the form that we read. Open an earlier copy of it, or send it to support@diyaccounting.co.uk.",
    ),
  XlsBookSourceError: () =>
    siteText("books.old-xls", "This file is in the older .xls format. Open it in Excel or LibreOffice and save it as .xlsx."),
};

/**
 * Why a file was not read, in the reader's language. An error that has no text here keeps its own words.
 * @param {Error} error - what the books bundle threw
 * @param {string} [reads] - the files that the form takes: "company", "vat" or "sole-trader"; a page that takes them all gives none
 * @returns {string}
 */
export function notReadReason(error, reads) {
  return REFUSED[error?.name]?.(error, reads) ?? error.message;
}

/**
 * What a book needs that this page cannot work out. The book opens and is kept, and no form takes a figure from it.
 * @param {{needs: {words: string}[]}} error - figuresHeldBack of the books bundle; words is what the book calls the field
 * @returns {string}
 */
export function unknownNeedText({ needs }) {
  const words = tenLines(needs.map((need) => need.words)).join(", ");
  return siteText(
    "books.unknown-need",
    "These records use something that this page cannot work out yet: {words}. Reload the page. Your records are not changed.",
    { words },
  );
}

const money = (amount) => amount.toLocaleString("en-GB", { style: "currency", currency: "GBP" });

/**
 * Why no form with a balance sheet takes a company's book whose opening balances are out: its balance sheet would not balance.
 * @param {{difference: number, assetsLessDebts: number, capitalAndReserves: number}} out - openingBalanceDifference of the books bundle
 * @returns {string}
 */
export function openingBalancesText({ difference, assetsLessDebts, capitalAndReserves }) {
  const pence = Math.round(Math.abs(difference) * 100);
  return siteText(
    "books.opening-balances",
    "Your opening balances are {amount} out: assets less debts come to {assets}, and share capital and reserves to {capital}. Correct them in your spreadsheet or your DIYA-GL book and load it again.",
    { amount: pence < 100 ? `${pence}p` : money(pence / 100), assets: money(assetsLessDebts), capital: money(capitalAndReserves) },
  );
}

const DETAILS = [
  [/^(?<file>\S+) is missing$/, (values) => siteText("books.detail-file", "{file} is missing", values)],
  [
    /^(?<file>\S+), sheet "(?<sheet>[^"]*)" is missing$/,
    (values) => siteText("books.detail-sheet", "{file}, sheet “{sheet}” is missing", values),
  ],
  [/^sheet "(?<sheet>[^"]*)" is missing$/, (values) => siteText("books.detail-sheet-of-file", "sheet “{sheet}” is missing", values)],
  [
    /^(?<file>\S+), sheet "(?<sheet>[^"]*)", cell (?<cell>\w+): expected header "(?<heading>[^"]*)"/,
    (values) => siteText("books.detail-heading", "{file}, sheet “{sheet}”, cell {cell}: the heading “{heading}” is not there", values),
  ],
  [
    /^sheet "(?<sheet>[^"]*)", cell (?<cell>\w+): expected header "(?<heading>[^"]*)"/,
    (values) => siteText("books.detail-heading-of-file", "sheet “{sheet}”, cell {cell}: the heading “{heading}” is not there", values),
  ],
  [
    /^"(?<name>[^"]*)" must have the name (?<file>\S+)$/,
    (values) => siteText("books.detail-name", "“{name}” must have the name {file}", values),
  ],
];

function detailInWords(line) {
  for (const [pattern, say] of DETAILS) {
    const match = pattern.exec(line);
    if (match) return { text: say(match.groups) };
  }
  return { text: line, lang: "en" };
}

/**
 * The list behind "Details" of a refusal: ten lines at the most. A line that has no text here is the package's own English,
 * and lang says so.
 * @param {Error & {details?: string[], errors?: string[]}} error
 * @returns {{text: string, lang?: string}[]}
 */
export function refusalDetails(error) {
  const lines = error?.name === "InvalidDiyaGlBookError" ? error.errors : error?.details;
  if (!Array.isArray(lines) || error.copies) return [];
  return tenLines(lines.map(detailInWords), (text) => ({ text }));
}
