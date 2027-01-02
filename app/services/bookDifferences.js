// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/services/bookDifferences.js
// What the DIYA-GL book of a company says differently from the register or from the filed accounts that it was made from, as
// a sentence. The diya-gl package gives each difference as a code and its values. The pages have this through the books
// bundle, in the reader's language, and the assistant's tools have it in English.

// page-chrome.js gives the text in the reader's language; without it the English stands.
function siteText(id, english, values) {
  if (globalThis.siteText) return globalThis.siteText(id, english, values);
  return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
}

const wholePounds = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", maximumFractionDigits: 0 });
const poundsAndPence = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", minimumFractionDigits: 2 });
const pounds = (amount) => (Number.isInteger(amount) ? wholePounds : poundsAndPence).format(amount);
const figure = (amount) => amount.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const YEARS = {
  "current-year": () => siteText("books.difference-current-year", "Current year"),
  "prior-year": () => siteText("books.difference-prior-year", "Prior year"),
};

function holdingInWords({ shareClass, holder, shares }) {
  return siteText("books.difference-holding", "{shareClass}, {holder}, {shares}", {
    shareClass: shareClass ?? siteText("books.difference-holding-no-class", "unnamed class"),
    holder: holder ?? siteText("books.difference-holding-no-name", "no holder named"),
    shares:
      shares === null
        ? siteText("books.difference-holding-no-shares", "no number of shares")
        : siteText("books.difference-holding-shares", "{count} shares", { count: shares }),
  });
}

const HOLDINGS = {
  "class": (values) =>
    siteText("books.difference-holding-class", "The book leaves out a holding: {holding}, in a class the book does not carry.", values),
  "not-whole": (values) =>
    siteText("books.difference-holding-not-whole", "The book leaves out a holding: {holding}, not a whole number of shares.", values),
  "no-holder": (values) =>
    siteText("books.difference-holding-no-holder", "The book leaves out a holding: {holding}, with no holder.", values),
  "places": (values) =>
    siteText(
      "books.difference-holding-places",
      "The book leaves out a holding: {holding}, past the {count} places of the register of members.",
      values,
    ),
};

const OFFICERS = {
  role: (values) => siteText("books.difference-officer-role", "{name} ({role}) holds a role the book does not carry", values),
  places: (values) =>
    siteText("books.difference-officer-places", "{name} ({role}) is past the {count} places of the officers sheet", values),
};

const MEMBERS = {
  "no-capital": (hasPackage) =>
    hasPackage
      ? siteText(
          "books.difference-no-capital-package",
          "There is no statement of capital to give the value of each share, so the book lists no members. Add them to the register of members in the spreadsheet package.",
        )
      : siteText(
          "books.difference-no-capital",
          "There is no statement of capital to give the value of each share, so the book lists no members.",
        ),
  "not-looked-up": (hasPackage) =>
    hasPackage
      ? siteText(
          "books.difference-no-members-package",
          "The shareholders were not looked up, so the book lists no members. Add them to the register of members in the spreadsheet package.",
        )
      : siteText("books.difference-no-members", "The shareholders were not looked up, so the book lists no members."),
};

// Each sentence takes the difference's values, with each date as the reader's page writes one.
const REGISTER = {
  "capital": ({ filed, stated }) =>
    siteText(
      "books.difference-capital",
      "The filed accounts show £{filed} called up share capital and the statement of capital £{stated}. The opening balance takes the filed figure; shares issued or bought back after the year end are a line in the new period.",
      { filed: figure(filed), stated: figure(stated) },
    ),
  "capital-currency": (values) =>
    siteText(
      "books.difference-capital-currency",
      "The statement of capital is in {currency}, not GBP, so the book carries no members.",
      values,
    ),
  "first-period": ({ issued }) =>
    issued === null
      ? siteText("books.difference-first-period", "The company has filed no accounts, so the book starts empty.")
      : siteText(
          "books.difference-first-period-issued",
          "The company has filed no accounts, so the book starts empty. The statement of capital gives £{issued} share capital issued; post it on the incorporation date.",
          { issued: figure(issued) },
        ),
  "holding-left-out": ({ reason, places, ...holding }) => HOLDINGS[reason]({ holding: holdingInWords(holding), count: places }),
  "no-figures": (values) =>
    siteText(
      "books.difference-no-figures",
      "The register holds accounts to {date}, but no figures could be read from them. Type the opening balances from the filed accounts.",
      values,
    ),
  "no-members": ({ reason, hasPackage }) => MEMBERS[reason](hasPackage),
  "officers-left-out": ({ officers, places }) =>
    siteText("books.difference-officers-left-out", "The book leaves out {count} officer(s): {officers}.", {
      count: officers.length,
      officers: officers
        .map(({ name, role, reason }) =>
          OFFICERS[reason]({ name, role: role || siteText("books.difference-no-role", "no role"), count: places }),
        )
        .join("; "),
    }),
  "period": (values) =>
    siteText(
      "books.difference-period",
      "The period runs {start} to {end}, which is not twelve whole months. The book file is available; the spreadsheet package is not.",
      values,
    ),
  "periods-between": (values) =>
    siteText(
      "books.difference-periods-between",
      "The book ends {end}, after the register's next period end {nextEnd}. The periods between are not on the register, so type the opening balances.",
      values,
    ),
  "share-classes": ({ count, carried }) =>
    carried === "every-class"
      ? siteText(
          "books.difference-share-classes-every",
          "The company has {count} share classes and the book states one nominal value, so it holds the members of every class.",
          { count },
        )
      : siteText(
          "books.difference-share-classes-largest",
          "The company has {count} share classes and the book states one nominal value, so it holds the members of the class with the largest nominal value.",
          { count },
        ),
  "shareholders-date": ({ date }) =>
    date === null
      ? siteText(
          "books.difference-shareholders-no-date",
          "The members are stated as at a date the register does not give; shares issued, bought back or transferred since are not in the book.",
        )
      : siteText(
          "books.difference-shareholders-date",
          "The members are stated as at {date}; shares issued, bought back or transferred since are not in the book.",
          { date },
        ),
  "shareholdings-total": (values) =>
    siteText(
      "books.difference-shareholdings-total",
      "The holdings of the {shareClass} shares add up to {held} and the statement of capital gives {stated}.",
      values,
    ),
};

// Each value of these but the year is an amount in pounds.
const ACCOUNTS = {
  "corporation-tax-owed": (values) =>
    siteText(
      "books.difference-corporation-tax-owed",
      "{year}: the book owes {bookAmount} Corporation Tax and the file {fileAmount}.",
      values,
    ),
  "corporation-tax-worked": (values) =>
    siteText(
      "books.difference-corporation-tax-worked",
      "{year}: the book works {bookAmount} Corporation Tax; the file states {fileAmount}. The accounts filed keep the file's figure.",
      values,
    ),
  "depreciation": (values) =>
    siteText(
      "books.difference-depreciation",
      "{year}: a depreciation charge of {amount} falls on no asset held at the start of the year.",
      values,
    ),
  "disposal": (values) =>
    siteText("books.difference-disposal", "{year}: a disposal of {amount} net book value at no proceeds is not posted.", values),
  "fixed-assets-fall": (values) =>
    siteText(
      "books.difference-fixed-assets-fall",
      "{year}: fixed assets fall by {amount} more than the charge and the disposals in the fixed asset note.",
      values,
    ),
  "fixed-assets-opening": (values) =>
    siteText(
      "books.difference-fixed-assets-opening",
      "{year}: the fixed asset note opens at a net book value of {noteValue} and the prior-year balance sheet states fixed assets of {balanceSheetValue}; the opening journal posts the gap of {gap} to the profit and loss account.",
      values,
    ),
  "net-assets": (values) =>
    siteText("books.difference-net-assets", "{year}: the book's net assets are {bookAmount} and the file's {fileAmount}.", values),
  "profit-and-loss": (values) =>
    siteText(
      "books.difference-profit-and-loss",
      "{year}: the book's profit and loss account is {bookAmount} and the file's {fileAmount}.",
      values,
    ),
  "profit-before-tax": (values) =>
    siteText(
      "books.difference-profit-before-tax",
      "{year}: the book's profit before tax is {bookAmount} and the file's {fileAmount}.",
      values,
    ),
  "stocks": (values) =>
    siteText(
      "books.difference-stocks",
      "{year}: the file states a change in stocks of {change} and its balance sheets a stock movement of {movement}.",
      values,
    ),
};

const DATES = ["date", "start", "end", "nextEnd"];
const withEach = (values, names, write) =>
  Object.fromEntries(Object.entries(values).map(([name, value]) => [name, names(name) && value !== null ? write(value) : value]));

/**
 * @param {{code: string, values: object}} difference - as buildBookFromRegister and readBookSource of the diya-gl package give it
 * @param {(isoDate: string) => string} dateText
 * @returns {string}
 */
export function bookDifferenceText({ code, values }, dateText) {
  if (ACCOUNTS[code]) {
    const { year, ...amounts } = values;
    return ACCOUNTS[code]({ ...withEach(amounts, () => true, pounds), year: YEARS[year]() });
  }
  return REGISTER[code](withEach(values, (name) => DATES.includes(name), dateText));
}
