// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/register-sentences.js
// The sentences of a DIYA-GL book that is built from the Companies House register. The diya-gl package gives a code with
// its values for each place where the book and the register differ, for each refusal to build the book, and for each reason
// that an accounts file cannot be read. Each code has its sentence here, in the reader's language. The spreadsheets site's
// scripts, which the download page runs, say each of them in the same words by the same ids. The assistant's tools read
// the English from here too (mcp/lib/register-differences.js).

import { siteText } from "./engine-words.js";
import { longDateText as day } from "./long-period.js";

// An amount with pence only when it has some, as in "1,000" and "10.50".
function amountFigure(amount) {
  const digits = Math.round(amount * 100) % 100 === 0 ? 0 : 2;
  return amount.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

// The same with its sign and its pound sign, as in "-£10.50".
const pounds = (amount) => (Math.round(amount * 100) < 0 ? "-£" : "£") + amountFigure(Math.abs(amount));

const ROLES = {
  "cic-manager": () => siteText("spreadsheets.generate.role-cic-manager", "community interest company manager"),
  "corporate-director": () => siteText("spreadsheets.generate.role-corporate-director", "corporate director"),
  "corporate-llp-designated-member": () =>
    siteText(
      "spreadsheets.generate.role-corporate-llp-designated-member",
      "corporate designated member of a limited liability partnership",
    ),
  "corporate-llp-member": () =>
    siteText("spreadsheets.generate.role-corporate-llp-member", "corporate member of a limited liability partnership"),
  "corporate-manager-of-an-eeig": () =>
    siteText("spreadsheets.generate.role-corporate-manager-of-an-eeig", "corporate manager of a European Economic Interest Grouping"),
  "corporate-managing-officer": () => siteText("spreadsheets.generate.role-corporate-managing-officer", "corporate managing officer"),
  "corporate-member-of-a-management-organ": () =>
    siteText("spreadsheets.generate.role-corporate-member-of-a-management-organ", "corporate member of a management organ"),
  "corporate-member-of-a-supervisory-organ": () =>
    siteText("spreadsheets.generate.role-corporate-member-of-a-supervisory-organ", "corporate member of a supervisory organ"),
  "corporate-member-of-an-administrative-organ": () =>
    siteText("spreadsheets.generate.role-corporate-member-of-an-administrative-organ", "corporate member of an administrative organ"),
  "corporate-nominee-director": () => siteText("spreadsheets.generate.role-corporate-nominee-director", "corporate nominee director"),
  "corporate-nominee-secretary": () => siteText("spreadsheets.generate.role-corporate-nominee-secretary", "corporate nominee secretary"),
  "corporate-secretary": () => siteText("spreadsheets.generate.role-corporate-secretary", "corporate secretary"),
  "director": () => siteText("spreadsheets.generate.role-director", "director"),
  "general-partner-in-a-limited-partnership": () =>
    siteText("spreadsheets.generate.role-general-partner-in-a-limited-partnership", "general partner in a limited partnership"),
  "judicial-factor": () => siteText("spreadsheets.generate.role-judicial-factor", "judicial factor"),
  "limited-partner-in-a-limited-partnership": () =>
    siteText("spreadsheets.generate.role-limited-partner-in-a-limited-partnership", "limited partner in a limited partnership"),
  "llp-designated-member": () =>
    siteText("spreadsheets.generate.role-llp-designated-member", "designated member of a limited liability partnership"),
  "llp-member": () => siteText("spreadsheets.generate.role-llp-member", "member of a limited liability partnership"),
  "manager-of-an-eeig": () => siteText("spreadsheets.generate.role-manager-of-an-eeig", "manager of a European Economic Interest Grouping"),
  "managing-officer": () => siteText("spreadsheets.generate.role-managing-officer", "managing officer"),
  "member-of-a-management-organ": () => siteText("spreadsheets.generate.role-member-of-a-management-organ", "member of a management organ"),
  "member-of-a-supervisory-organ": () =>
    siteText("spreadsheets.generate.role-member-of-a-supervisory-organ", "member of a supervisory organ"),
  "member-of-an-administrative-organ": () =>
    siteText("spreadsheets.generate.role-member-of-an-administrative-organ", "member of an administrative organ"),
  "nominee-director": () => siteText("spreadsheets.generate.role-nominee-director", "nominee director"),
  "nominee-secretary": () => siteText("spreadsheets.generate.role-nominee-secretary", "nominee secretary"),
  "person-authorised-to-accept": () =>
    siteText("spreadsheets.generate.role-person-authorised-to-accept", "person authorised to accept service"),
  "person-authorised-to-represent": () =>
    siteText("spreadsheets.generate.role-person-authorised-to-represent", "person authorised to represent the company"),
  "person-authorised-to-represent-and-accept": () =>
    siteText(
      "spreadsheets.generate.role-person-authorised-to-represent-and-accept",
      "person authorised to represent the company and accept service",
    ),
  "receiver-and-manager": () => siteText("spreadsheets.generate.role-receiver-and-manager", "receiver and manager"),
  "secretary": () => siteText("spreadsheets.generate.role-secretary", "secretary"),
};

// Companies House can add a role to its list, and the role's own name is in words with hyphens between them.
function roleWords(role) {
  if (!role) return siteText("spreadsheets.generate.difference-no-role", "no role");
  return ROLES[role]?.() ?? role.replaceAll("-", " ");
}

function officerWords({ name, role, reason }, places) {
  return reason === "places"
    ? siteText("spreadsheets.generate.difference-officer-places", "{name} ({role}) is past the {count} places of the officers sheet", {
        name,
        role: roleWords(role),
        count: places,
      })
    : siteText("spreadsheets.generate.difference-officer-role", "{name} ({role}) holds a role the book does not carry", {
        name,
        role: roleWords(role),
      });
}

function sharesWords(shares) {
  if (shares === null) return siteText("spreadsheets.generate.difference-holding-no-shares", "no number of shares");
  if (Number(shares) === 1) return siteText("spreadsheets.generate.difference-holding-shares-one", "{count} share", { count: shares });
  return siteText("spreadsheets.generate.difference-holding-shares", "{count} shares", { count: shares });
}

function holdingWords({ shareClass, holder, shares }) {
  return siteText("spreadsheets.generate.difference-holding", "{shareClass}, {holder}, {shares}", {
    shareClass: shareClass ?? siteText("spreadsheets.generate.difference-holding-no-class", "unnamed class"),
    holder: holder ?? siteText("spreadsheets.generate.difference-holding-no-name", "no holder named"),
    shares: sharesWords(shares),
  });
}

const differenceYear = (year) =>
  year === "current-year"
    ? siteText("spreadsheets.generate.difference-current-year", "Current year")
    : siteText("spreadsheets.generate.difference-prior-year", "Prior year");
const accountsYear = (year) =>
  year === "current-year"
    ? siteText("spreadsheets.generate.unreadable-current-year", "current-year")
    : siteText("spreadsheets.generate.unreadable-prior-year", "prior-year");

const unknown = (code) => new Error(`The code ${code} has no sentence`);

const DIFFERENCES = {
  "capital": ({ filed, stated }) =>
    siteText(
      "spreadsheets.generate.difference-capital",
      "The filed accounts show £{filed} called up share capital and the statement of capital £{stated}. The opening balance takes the filed figure; shares issued or bought back after the year end are a line in the new period.",
      { filed: amountFigure(filed), stated: amountFigure(stated) },
    ),
  "capital-currency": ({ currency }) =>
    siteText(
      "spreadsheets.generate.difference-capital-currency",
      "The statement of capital is in {currency}, not GBP, so the book carries no members.",
      { currency },
    ),
  "first-period": ({ issued }) => {
    if (issued === null)
      return siteText("spreadsheets.generate.difference-first-period", "The company has filed no accounts, so the book starts empty.");
    return siteText(
      "spreadsheets.generate.difference-first-period-issued",
      "The company has filed no accounts, so the book starts empty. The statement of capital gives £{issued} share capital issued; post it on the incorporation date.",
      { issued: amountFigure(issued) },
    );
  },
  "holding-left-out": ({ holder, places, reason, shareClass, shares }) => {
    if (reason === "class")
      return siteText(
        "spreadsheets.generate.difference-holding-class",
        "The book leaves out a holding: {holding}, in a class the book does not carry.",
        { holding: holdingWords({ shareClass, holder, shares }) },
      );
    if (reason === "not-whole")
      return siteText(
        "spreadsheets.generate.difference-holding-not-whole",
        "The book leaves out a holding: {holding}, not a whole number of shares.",
        { holding: holdingWords({ shareClass, holder, shares }) },
      );
    if (reason === "no-holder")
      return siteText("spreadsheets.generate.difference-holding-no-holder", "The book leaves out a holding: {holding}, with no holder.", {
        holding: holdingWords({ shareClass, holder, shares }),
      });
    if (reason === "places")
      return siteText(
        "spreadsheets.generate.difference-holding-places",
        "The book leaves out a holding: {holding}, past the {count} places of the register of members.",
        { holding: holdingWords({ shareClass, holder, shares }), count: places },
      );
    throw unknown("holding-left-out");
  },
  "no-figures": ({ date }) =>
    siteText(
      "spreadsheets.generate.difference-no-figures",
      "The register holds accounts to {date}, but no figures could be read from them. Type the opening balances from the filed accounts.",
      { date: day(date) },
    ),
  "no-members": ({ hasPackage, reason }) => {
    if (reason === "no-capital" && hasPackage)
      return siteText(
        "spreadsheets.generate.difference-no-capital-package",
        "There is no statement of capital to give the value of each share, so the book lists no members. Add them to the register of members in the spreadsheet package.",
      );
    if (reason === "no-capital" && !hasPackage)
      return siteText(
        "spreadsheets.generate.difference-no-capital",
        "There is no statement of capital to give the value of each share, so the book lists no members.",
      );
    if (reason === "not-looked-up" && hasPackage)
      return siteText(
        "spreadsheets.generate.difference-no-members-package",
        "The shareholders were not looked up, so the book lists no members. Add them to the register of members in the spreadsheet package.",
      );
    if (reason === "not-looked-up" && !hasPackage)
      return siteText("spreadsheets.generate.difference-no-members", "The shareholders were not looked up, so the book lists no members.");
    throw unknown("no-members");
  },
  "officers-left-out": ({ officers, places }) => {
    const left = { count: officers.length, officers: officers.map((officer) => officerWords(officer, places)).join("; ") };
    return left.count === 1
      ? siteText("spreadsheets.generate.difference-officers-left-out-one", "The book leaves out {count} officer: {officers}.", left)
      : siteText("spreadsheets.generate.difference-officers-left-out", "The book leaves out {count} officers: {officers}.", left);
  },
  "period": ({ end, start }) =>
    siteText(
      "spreadsheets.generate.difference-period",
      "The period runs {start} to {end}, which is not twelve whole months. The book file is available; the spreadsheet package is not.",
      { start: day(start), end: day(end) },
    ),
  "periods-between": ({ end, nextEnd, from, to, accountsEnd }) => {
    const dates = { end: day(end), nextEnd: day(nextEnd), from: day(from), to: day(to) };
    if (accountsEnd === null)
      return siteText(
        "spreadsheets.generate.difference-periods-between-no-figures",
        "The book ends {end}, after the register's next period end {nextEnd}. The register has no accounts from {from} to {to}, so type the opening balances at {to}.",
        dates,
      );
    return siteText(
      "spreadsheets.generate.difference-periods-between-opening",
      "The book ends {end}, after the register's next period end {nextEnd}. The opening balances are those of the accounts to {accountsEnd}, the last on the register, so what the company did from {from} to {to} is not in them. Correct them from the accounts of that time.",
      { ...dates, accountsEnd: day(accountsEnd) },
    );
  },
  "share-classes": ({ carried, count }) => {
    if (carried === "every-class")
      return siteText(
        "spreadsheets.generate.difference-share-classes-every",
        "The company has {count} share classes and the book states one nominal value, so it holds the members of every class.",
        { count },
      );
    if (carried === "largest-class")
      return siteText(
        "spreadsheets.generate.difference-share-classes-largest",
        "The company has {count} share classes and the book states one nominal value, so it holds the members of the class with the largest nominal value.",
        { count },
      );
    throw unknown("share-classes");
  },
  "shareholders-date": ({ date }) => {
    if (date === null)
      return siteText(
        "spreadsheets.generate.difference-shareholders-no-date",
        "The members are stated as at a date the register does not give; shares issued, bought back or transferred since are not in the book.",
      );
    return siteText(
      "spreadsheets.generate.difference-shareholders-date",
      "The members are stated as at {date}; shares issued, bought back or transferred since are not in the book.",
      { date: day(date) },
    );
  },
  "shareholdings-total": ({ held, shareClass, stated }) =>
    siteText(
      "spreadsheets.generate.difference-shareholdings-total",
      "The holdings of the {shareClass} shares add up to {held} and the statement of capital gives {stated}.",
      { shareClass, held, stated },
    ),
  "corporation-tax-owed": ({ bookAmount, fileAmount, year }) =>
    siteText(
      "spreadsheets.generate.difference-corporation-tax-owed",
      "{year}: the book owes {bookAmount} Corporation Tax and the file {fileAmount}.",
      { year: differenceYear(year), bookAmount: pounds(bookAmount), fileAmount: pounds(fileAmount) },
    ),
  "corporation-tax-worked": ({ bookAmount, fileAmount, year }) =>
    siteText(
      "spreadsheets.generate.difference-corporation-tax-worked",
      "{year}: the book works {bookAmount} Corporation Tax; the file states {fileAmount}. The accounts filed keep the file's figure.",
      { year: differenceYear(year), bookAmount: pounds(bookAmount), fileAmount: pounds(fileAmount) },
    ),
  "depreciation": ({ amount, year }) =>
    siteText(
      "spreadsheets.generate.difference-depreciation",
      "{year}: a depreciation charge of {amount} falls on no asset held at the start of the year.",
      { year: differenceYear(year), amount: pounds(amount) },
    ),
  "disposal": ({ amount, year }) =>
    siteText("spreadsheets.generate.difference-disposal", "{year}: a disposal of {amount} net book value at no proceeds is not posted.", {
      year: differenceYear(year),
      amount: pounds(amount),
    }),
  "fixed-assets-fall": ({ amount, year }) =>
    siteText(
      "spreadsheets.generate.difference-fixed-assets-fall",
      "{year}: fixed assets fall by {amount} more than the charge and the disposals in the fixed asset note.",
      { year: differenceYear(year), amount: pounds(amount) },
    ),
  "fixed-assets-opening": ({ balanceSheetValue, gap, noteValue, year }) =>
    siteText(
      "spreadsheets.generate.difference-fixed-assets-opening",
      "{year}: the fixed asset note opens at a net book value of {noteValue} and the prior-year balance sheet states fixed assets of {balanceSheetValue}; the opening journal posts the gap of {gap} to the profit and loss account.",
      {
        year: differenceYear(year),
        noteValue: pounds(noteValue),
        balanceSheetValue: pounds(balanceSheetValue),
        gap: pounds(gap),
      },
    ),
  "net-assets": ({ bookAmount, fileAmount, year }) =>
    siteText("spreadsheets.generate.difference-net-assets", "{year}: the book's net assets are {bookAmount} and the file's {fileAmount}.", {
      year: differenceYear(year),
      bookAmount: pounds(bookAmount),
      fileAmount: pounds(fileAmount),
    }),
  "profit-and-loss": ({ bookAmount, fileAmount, year }) =>
    siteText(
      "spreadsheets.generate.difference-profit-and-loss",
      "{year}: the book's profit and loss account is {bookAmount} and the file's {fileAmount}.",
      { year: differenceYear(year), bookAmount: pounds(bookAmount), fileAmount: pounds(fileAmount) },
    ),
  "profit-before-tax": ({ bookAmount, fileAmount, year }) =>
    siteText(
      "spreadsheets.generate.difference-profit-before-tax",
      "{year}: the book's profit before tax is {bookAmount} and the file's {fileAmount}.",
      { year: differenceYear(year), bookAmount: pounds(bookAmount), fileAmount: pounds(fileAmount) },
    ),
  "stocks": ({ change, movement, year }) =>
    siteText(
      "spreadsheets.generate.difference-stocks",
      "{year}: the file states a change in stocks of {change} and its balance sheets a stock movement of {movement}.",
      { year: differenceYear(year), change: pounds(change), movement: pounds(movement) },
    ),
};

const REFUSALS = {
  "accounts-of-other-company": ({ companyNumber, filedNumber }) =>
    siteText(
      "spreadsheets.generate.refusal-accounts-of-other-company",
      "The filed accounts are for company {filedNumber}, not {companyNumber}.",
      { filedNumber, companyNumber },
    ),
  "accounts-period-end": ({ expectedEnd, filedEnd, start }) =>
    siteText(
      "spreadsheets.generate.refusal-accounts-period-end",
      "The filed accounts end {filedEnd}; the next period starts {start}, so they must end {expectedEnd}.",
      { filedEnd: day(filedEnd), start: day(start), expectedEnd: day(expectedEnd) },
    ),
  "company-name-missing": () =>
    siteText("spreadsheets.generate.refusal-company-name-missing", "Companies House gives no name for this company."),
  "company-number-format": ({ companyNumber }) =>
    siteText(
      "spreadsheets.generate.refusal-company-number-format",
      "The company number {companyNumber} is not eight digits or two letters and six digits.",
      { companyNumber },
    ),
  "company-number-missing": () =>
    siteText("spreadsheets.generate.refusal-company-number-missing", "Companies House gives no number for this company."),
  "period-end-before-register": ({ nextEnd, periodEnd }) =>
    siteText(
      "spreadsheets.generate.refusal-period-end-before-register",
      "The period end {periodEnd} is before the register's next period end {nextEnd}.",
      { periodEnd: day(periodEnd), nextEnd: day(nextEnd) },
    ),
  "period-end-format": ({ periodEnd }) =>
    siteText("spreadsheets.generate.refusal-period-end-format", "The period end {periodEnd} is not a date.", { periodEnd }),
  "period-end-missing": () =>
    siteText("spreadsheets.generate.refusal-period-end-missing", "The register gives no end for the next accounting period."),
  "period-reversed": ({ end, start }) =>
    siteText("spreadsheets.generate.refusal-period-reversed", "The period starts {start}, after its end {end}.", {
      start: day(start),
      end: day(end),
    }),
  "period-start-missing": () =>
    siteText("spreadsheets.generate.refusal-period-start-missing", "The register gives no start for the next accounting period."),
  "profile-missing": () => siteText("spreadsheets.generate.refusal-profile-missing", "Companies House gives no details of this company."),
  "tax-rates-not-loaded": ({ end }) =>
    siteText(
      "spreadsheets.generate.refusal-tax-rates-not-loaded",
      "The tax rates for the year ended {end} did not load. Check your connection, then try again.",
      { end: day(end) },
    ),
  "tax-year-missing": ({ end }) =>
    siteText("spreadsheets.generate.refusal-tax-year-missing", "The package builder has no tax rates for the year ended {end}.", {
      end: day(end),
    }),
};

const UNREADABLE = {
  "accounts-alone": () => siteText("spreadsheets.generate.unreadable-accounts-alone", "Open the accounts files on their own."),
  "balance-capital-and-reserves": ({ stated, worked, year }) =>
    siteText(
      "spreadsheets.generate.unreadable-balance-capital-and-reserves",
      "The {year} balance sheet does not balance: fixed assets plus current assets less creditors is {worked}, the file states capital and reserves of {stated}.",
      { year: accountsYear(year), worked: pounds(worked), stated: pounds(stated) },
    ),
  "balance-net-assets": ({ stated, worked, year }) =>
    siteText(
      "spreadsheets.generate.unreadable-balance-net-assets",
      "The {year} balance sheet does not balance: fixed assets plus current assets less creditors is {worked}, the file states net assets of {stated}.",
      { year: accountsYear(year), worked: pounds(worked), stated: pounds(stated) },
    ),
  "capital-and-reserves-lines": ({ lines, stated, year }) =>
    siteText(
      "spreadsheets.generate.unreadable-capital-and-reserves-lines",
      "The {year} capital and reserves of {stated} differ from the lines under it, which add up to {lines}.",
      { year: accountsYear(year), stated: pounds(stated), lines: pounds(lines) },
    ),
  "companies-differ": ({ numbers }) =>
    siteText("spreadsheets.generate.unreadable-companies-differ", "The files are for different companies ({numbers}).", {
      numbers: numbers.join(", "),
    }),
  "context-incomplete": ({ id }) =>
    siteText("spreadsheets.generate.unreadable-context-incomplete", "The file has a context (‘{id}’) with no entity or period.", { id }),
  "contexts-differ": ({ id }) =>
    siteText("spreadsheets.generate.unreadable-contexts-differ", "The files define the context ‘{id}’ differently.", { id }),
  "creditors-lines": ({ lines, stated, year }) =>
    siteText(
      "spreadsheets.generate.unreadable-creditors-lines",
      "The {year} creditors within one year of {stated} differ from the lines under it, which add up to {lines}.",
      { year: accountsYear(year), stated: pounds(stated), lines: pounds(lines) },
    ),
  "creditors-no-maturity": ({ amount, year }) =>
    siteText(
      "spreadsheets.generate.unreadable-creditors-no-maturity",
      "{year}: the creditors of {amount} state no maturity, and the file's net current assets and total assets less current liabilities do not place them within one year.",
      { year: differenceYear(year), amount: pounds(amount) },
    ),
  "current-assets-lines": ({ lines, stated, year }) =>
    siteText(
      "spreadsheets.generate.unreadable-current-assets-lines",
      "The {year} current assets of {stated} differ from the lines under it, which add up to {lines}.",
      { year: accountsYear(year), stated: pounds(stated), lines: pounds(lines) },
    ),
  "date-format": ({ format, text }) =>
    siteText("spreadsheets.generate.unreadable-date-format", "The date ‘{text}’ does not fit the format ‘{format}’.", { text, format }),
  "dormant": () =>
    siteText("spreadsheets.generate.unreadable-dormant", "This file is for a dormant company; use the dormant accounts page."),
  "fact-context-missing": ({ context, fact }) =>
    siteText(
      "spreadsheets.generate.unreadable-fact-context-missing",
      "The fact {fact} refers to the context ‘{context}’, which the file does not define.",
      { fact, context },
    ),
  "fact-currency": ({ fact, unit }) =>
    siteText(
      "spreadsheets.generate.unreadable-fact-currency",
      "The fact {fact} is stated in {unit}; DIYA-GL reads pounds sterling (GBP), shares and pure numbers.",
      { fact, unit },
    ),
  "fact-stated-twice": ({ fact, first, second }) =>
    siteText(
      "spreadsheets.generate.unreadable-fact-stated-twice",
      "{fact} is stated twice for the same period with different values ({first} and {second}).",
      { fact, first, second },
    ),
  "fact-unit-missing": ({ fact, unit }) =>
    siteText(
      "spreadsheets.generate.unreadable-fact-unit-missing",
      "The fact {fact} refers to the unit ‘{unit}’, which the file does not define.",
      { fact, unit },
    ),
  "format-unknown": ({ format }) =>
    siteText("spreadsheets.generate.unreadable-format-unknown", "The file uses the format ‘{format}’, which DIYA-GL does not read.", {
      format,
    }),
  "format-unregistered": ({ format }) =>
    siteText(
      "spreadsheets.generate.unreadable-format-unregistered",
      "The file uses the format ‘{format}’, which is not in a transformation registry DIYA-GL reads.",
      { format },
    ),
  "instance-in-set": ({ name }) => {
    if (name === null)
      return siteText(
        "spreadsheets.generate.unreadable-instance-in-set-unnamed",
        "One of the files is an XBRL instance; an instance is one file.",
      );
    return siteText("spreadsheets.generate.unreadable-instance-in-set", "‘{name}’ is an XBRL instance; an instance is one file.", { name });
  },
  "languages-companies-differ": () =>
    siteText("spreadsheets.generate.unreadable-languages-companies-differ", "The English and Welsh accounts are for different companies."),
  "languages-figures-differ": ({ fact }) =>
    siteText("spreadsheets.generate.unreadable-languages-figures-differ", "The English and Welsh accounts differ at {fact}.", { fact }),
  "languages-periods-differ": () =>
    siteText("spreadsheets.generate.unreadable-languages-periods-differ", "The English and Welsh accounts are for different periods."),
  "net-assets-and-capital-differ": ({ capitalAndReserves, netAssets, year }) =>
    siteText(
      "spreadsheets.generate.unreadable-net-assets-and-capital-differ",
      "The {year} net assets ({netAssets}) differ from capital and reserves ({capitalAndReserves}).",
      { year: accountsYear(year), netAssets: pounds(netAssets), capitalAndReserves: pounds(capitalAndReserves) },
    ),
  "net-current-assets": ({ stated, worked, year }) =>
    siteText(
      "spreadsheets.generate.unreadable-net-current-assets",
      "The {year} net current assets are stated as {stated}; current assets less creditors within one year give {worked}.",
      { year: accountsYear(year), stated: pounds(stated), worked: pounds(worked) },
    ),
  "no-balance-sheet": () =>
    siteText("spreadsheets.generate.unreadable-no-balance-sheet", "This file has no balance sheet for its own year."),
  "no-default-target": ({ targets }) =>
    siteText(
      "spreadsheets.generate.unreadable-no-default-target",
      "The set has no facts for the default target; its facts are for the targets {targets}.",
      { targets: targets.join(", ") },
    ),
  "no-file": () => siteText("spreadsheets.generate.unreadable-no-file", "There is no file to read."),
  "no-period": () => siteText("spreadsheets.generate.unreadable-no-period", "This file states no accounting period."),
  "no-prior-year-balance-sheet": () =>
    siteText(
      "spreadsheets.generate.unreadable-no-prior-year-balance-sheet",
      "This file has no prior-year balance sheet; both years are needed unless the company is new.",
    ),
  "not-dormant": () =>
    siteText(
      "spreadsheets.generate.unreadable-not-dormant",
      "This file is not for a dormant company; the dormant accounts page takes a dormant company's file.",
    ),
  "not-ixbrl": ({ name }) => {
    if (name === null)
      return siteText(
        "spreadsheets.generate.unreadable-not-ixbrl-unnamed",
        "This file is not an Inline XBRL document or an XBRL instance.",
      );
    return siteText("spreadsheets.generate.unreadable-not-ixbrl", "‘{name}’ is not an Inline XBRL document or an XBRL instance.", { name });
  },
  "number-format": ({ format, text }) =>
    siteText("spreadsheets.generate.unreadable-number-format", "The number ‘{text}’ does not fit the format ‘{format}’.", { text, format }),
  "other-company": ({ companyNumber, expectedNumber }) =>
    siteText(
      "spreadsheets.generate.unreadable-other-company",
      "This file is for company {companyNumber}; the company looked up is {expectedNumber}.",
      { companyNumber, expectedNumber },
    ),
  "other-period-end": ({ end, expectedEnd }) =>
    siteText(
      "spreadsheets.generate.unreadable-other-period-end",
      "This file's accounts end on {end}; they were expected to end on {expectedEnd}.",
      { end: day(end), expectedEnd: day(expectedEnd) },
    ),
  "other-period-start": ({ expectedStart, start }) =>
    siteText(
      "spreadsheets.generate.unreadable-other-period-start",
      "This file's accounts start on {start}; they were expected to start on {expectedStart}.",
      { start: day(start), expectedStart: day(expectedStart) },
    ),
  "other-regime": ({ expectedRegime }) => {
    if (expectedRegime === "micro")
      return siteText(
        "spreadsheets.generate.unreadable-regime-small",
        "This file is a small company's accounts; this page takes a micro-entity's accounts.",
      );
    if (expectedRegime === "small")
      return siteText(
        "spreadsheets.generate.unreadable-regime-micro",
        "This file is a micro-entity's accounts; this page takes a small company's accounts.",
      );
    throw unknown("other-regime");
  },
  "prefix-undeclared": ({ kind, text }) => {
    if (kind === "format")
      return siteText("spreadsheets.generate.unreadable-prefix-format", "The file has a format ‘{text}’ whose prefix is not declared.", {
        text,
      });
    if (kind === "member")
      return siteText(
        "spreadsheets.generate.unreadable-prefix-member",
        "The file has a dimension member ‘{text}’ whose prefix is not declared.",
        { text },
      );
    if (kind === "measure")
      return siteText("spreadsheets.generate.unreadable-prefix-measure", "The file has a measure ‘{text}’ whose prefix is not declared.", {
        text,
      });
    if (kind === "concept")
      return siteText(
        "spreadsheets.generate.unreadable-prefix-concept",
        "The file has a concept name ‘{text}’ whose prefix is not declared.",
        { text },
      );
    throw unknown("prefix-undeclared");
  },
  "profit-and-loss-one-year": () =>
    siteText(
      "spreadsheets.generate.unreadable-profit-and-loss-one-year",
      "This file has a profit and loss account for one year but not the other; both years are needed unless the company is new.",
    ),
  "profit-lines": ({ line, stated, worked, year }) => {
    if (line === "gross-profit")
      return siteText(
        "spreadsheets.generate.unreadable-gross-profit",
        "The {year} gross profit of {stated} differs from the lines that make it, which give {worked}.",
        { year: accountsYear(year), stated: pounds(stated), worked: pounds(worked) },
      );
    if (line === "operating-profit")
      return siteText(
        "spreadsheets.generate.unreadable-operating-profit",
        "The {year} operating profit of {stated} differs from the lines that make it, which give {worked}.",
        { year: accountsYear(year), stated: pounds(stated), worked: pounds(worked) },
      );
    if (line === "profit-before-tax")
      return siteText(
        "spreadsheets.generate.unreadable-profit-before-tax",
        "The {year} profit before tax of {stated} differs from the lines that make it, which give {worked}.",
        { year: accountsYear(year), stated: pounds(stated), worked: pounds(worked) },
      );
    if (line === "profit-for-year")
      return siteText(
        "spreadsheets.generate.unreadable-profit-for-year",
        "The {year} profit for the year of {stated} differs from the lines that make it, which give {worked}.",
        { year: accountsYear(year), stated: pounds(stated), worked: pounds(worked) },
      );
    throw unknown("profit-lines");
  },
  "set-contexts-elsewhere": () =>
    siteText(
      "spreadsheets.generate.unreadable-set-contexts-elsewhere",
      "This file is one part of a document set: its contexts are in another file. Open all the files of the set together, or the zip.",
    ),
  "set-fact-continues": () =>
    siteText(
      "spreadsheets.generate.unreadable-set-fact-continues",
      "This file is one part of a document set: a fact continues in another file. Open all the files of the set together, or the zip.",
    ),
  "suite-date": ({ date, readDate }) => {
    if (date === null)
      return siteText(
        "spreadsheets.generate.unreadable-suite-no-date",
        "This file uses the UK GAAP taxonomy and gives no date for it; the suite that can be read is the one of {readDate}.",
        { readDate: day(readDate) },
      );
    return siteText(
      "spreadsheets.generate.unreadable-suite-date",
      "This file uses the UK GAAP taxonomy of {date}; the suite that can be read is the one of {readDate}.",
      { date: day(date), readDate: day(readDate) },
    );
  },
  "suite-not-read": ({ suite }) =>
    siteText(
      "spreadsheets.generate.unreadable-suite-not-read",
      "This file uses the {suite} taxonomy; only FRS 102 and FRS 105 accounts can be read.",
      { suite },
    ),
  "suites-differ": ({ suites }) =>
    siteText("spreadsheets.generate.unreadable-suites-differ", "The files name different taxonomy suites ({suites}).", {
      suites: suites.join(", "),
    }),
  "tax-tables-missing": ({ end }) =>
    siteText("spreadsheets.generate.unreadable-tax-tables-missing", "DIYA-GL has no tax tables for the year ended {end}.", {
      end: day(end),
    }),
  "total-assets-less-current-liabilities": ({ stated, worked, year }) =>
    siteText(
      "spreadsheets.generate.unreadable-total-assets-less-current-liabilities",
      "The {year} total assets less current liabilities are stated as {stated}; the lines give {worked}.",
      { year: accountsYear(year), stated: pounds(stated), worked: pounds(worked) },
    ),
  "units-differ": ({ id }) =>
    siteText("spreadsheets.generate.unreadable-units-differ", "The files define the unit ‘{id}’ differently.", { id }),
  "xml-malformed": () => siteText("spreadsheets.generate.unreadable-xml-malformed", "The file is not well-formed XML."),
  "zip-folder-of-several": ({ directory }) =>
    siteText(
      "spreadsheets.generate.unreadable-zip-folder-of-several",
      "The zip holds more than one accounts file in ‘{directory}/’; a package folder holds one.",
      { directory },
    ),
  "zip-folder-unknown": () =>
    siteText(
      "spreadsheets.generate.unreadable-zip-folder-unknown",
      "The zip holds accounts in a folder DIYA-GL does not recognise; open the accounts file on its own.",
    ),
  "zip-no-own-accounts": () =>
    siteText(
      "spreadsheets.generate.unreadable-zip-no-own-accounts",
      "The zip holds several folders and none is the company's own accounts; open the accounts file on its own.",
    ),
};

function sentenceOf(sentences, { code, values }) {
  if (!Object.hasOwn(sentences, code)) throw unknown(code);
  return sentences[code](values);
}

/** Where the book and the register, or the book and the filed accounts, differ: one of buildBookFromRegister's differences. */
export const differenceSentence = (difference) => sentenceOf(DIFFERENCES, difference);

/** Why no book was built: a RegisterBookError of the package. */
export const refusalSentence = (error) => sentenceOf(REFUSALS, error);

/** Why an accounts file could not be read: an IxbrlError of the package. */
export const unreadableSentence = (error) => sentenceOf(UNREADABLE, error);
