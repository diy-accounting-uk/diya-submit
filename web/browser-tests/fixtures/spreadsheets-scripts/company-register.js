// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// What the download page and the DIYA-GL books page share when they look a company up: the two
// public Submit routes, the period dates of the lookup, the fields the book builder reads from
// the register answer, the sentences for what the builder and the reader of filed accounts give as
// codes, and the address of the DIYA-GL page that starts a book for a company.
// One source: the DIYA-GL bundle build copies this file onto diya-gl.co.uk. Neither page calls
// Companies House; both call DIY Accounting Submit's public routes.

// The text in the reader's language where the page has siteText, and the English where it has
// not. A page can load this file without the others that declare this function, so each one
// declares it, with the same body.
function textForReader(id, english, values) {
  if (typeof siteText === "function") return siteText(id, english, values);
  return english.replace(/\{([A-Za-z]+)\}/g, function (place, name) {
    return values[name];
  });
}

// Submit's public routes; a page under Submit's own /accounting/ calls them on its own origin.
var SUBMIT_API_ORIGIN = globalThis.DiyaGlMode && globalThis.DiyaGlMode.embedded ? "" : "https://submit.diyaccounting.co.uk";
var COMPANY_DEADLINES_URL = SUBMIT_API_ORIGIN + "/api/v1/public/company-deadlines";
var COMPANY_MIN_QUERY_LENGTH = 2;
var COMPANY_MAX_COMPUTED_PERIODS = 3;
var ACCOUNTS_DUE_MONTHS_AFTER_PERIOD_END = 9;

// The month names in the reader's language when a script reads them, which can be after the
// page changes language.
Object.defineProperty(globalThis, "COMPANY_MONTH_NAMES", {
  configurable: true,
  get: function () {
    return [
      textForReader("spreadsheets.register.month-january", "January"),
      textForReader("spreadsheets.register.month-february", "February"),
      textForReader("spreadsheets.register.month-march", "March"),
      textForReader("spreadsheets.register.month-april", "April"),
      textForReader("spreadsheets.register.month-may", "May"),
      textForReader("spreadsheets.register.month-june", "June"),
      textForReader("spreadsheets.register.month-july", "July"),
      textForReader("spreadsheets.register.month-august", "August"),
      textForReader("spreadsheets.register.month-september", "September"),
      textForReader("spreadsheets.register.month-october", "October"),
      textForReader("spreadsheets.register.month-november", "November"),
      textForReader("spreadsheets.register.month-december", "December"),
    ];
  },
});

function isIsoDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(value + "T00:00:00Z"));
}

function formatIsoDate(iso) {
  var parts = iso.split("-");
  return Number(parts[2]) + " " + COMPANY_MONTH_NAMES[Number(parts[1]) - 1] + " " + parts[0];
}

function daysInMonth(year, monthIndex) {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

// Adds whole months. A date at the end of its month stays at the end of the target month;
// any other day is kept, or cut back to the last day when the target month is shorter.
function addMonthsIso(iso, months) {
  var parts = iso.split("-").map(Number);
  var total = parts[0] * 12 + (parts[1] - 1) + months;
  var year = Math.floor(total / 12);
  var monthIndex = total - year * 12;
  var wasMonthEnd = parts[2] === daysInMonth(parts[0], parts[1] - 1);
  var day = wasMonthEnd ? daysInMonth(year, monthIndex) : Math.min(parts[2], daysInMonth(year, monthIndex));
  return year + "-" + String(monthIndex + 1).padStart(2, "0") + "-" + String(day).padStart(2, "0");
}

function dayAfterIso(iso) {
  var next = new Date(Date.parse(iso + "T00:00:00Z") + 24 * 60 * 60 * 1000);
  return next.toISOString().slice(0, 10);
}

// The periods with no accounts filed, earliest first. The first is the period Companies House
// states. Each later one is the twelve months that follow, marked computed, and is listed while
// the period before it has already ended. A missing date is left out: nothing is worked out
// from it.
function unfiledPeriods(answer, todayIso) {
  if (!answer || !isIsoDate(answer.accountsNextPeriodEnd)) return [];
  var periods = [
    {
      start: isIsoDate(answer.accountsNextPeriodStart) ? answer.accountsNextPeriodStart : null,
      end: answer.accountsNextPeriodEnd,
      due: isIsoDate(answer.accountsNextDue) ? answer.accountsNextDue : null,
      overdue: answer.accountsOverdue === true,
      computed: false,
    },
  ];
  var previousEnd = answer.accountsNextPeriodEnd;
  while (previousEnd < todayIso && periods.length <= COMPANY_MAX_COMPUTED_PERIODS) {
    var end = addMonthsIso(previousEnd, 12);
    periods.push({
      start: dayAfterIso(previousEnd),
      end: end,
      due: addMonthsIso(end, ACCOUNTS_DUE_MONTHS_AFTER_PERIOD_END),
      overdue: false,
      computed: true,
    });
    previousEnd = end;
  }
  return periods;
}

function periodWords(period) {
  var values = { end: formatIsoDate(period.end) };
  if (period.start) values.start = formatIsoDate(period.start);
  if (period.due) values.due = formatIsoDate(period.due);
  if (period.start && period.due) {
    return textForReader("spreadsheets.register.period-due", "{start} to {end}, accounts due {due}", values);
  }
  if (period.start) return textForReader("spreadsheets.register.period", "{start} to {end}", values);
  if (period.due) {
    return textForReader("spreadsheets.register.period-ending-due", "Period ending {end}, accounts due {due}", values);
  }
  return textForReader("spreadsheets.register.period-ending", "Period ending {end}", values);
}

function CompanyLookupError(status) {
  this.status = status;
}

function fetchCompanyDeadlines(parameter, value) {
  return fetch(COMPANY_DEADLINES_URL + "?" + parameter + "=" + encodeURIComponent(value)).then(
    function (response) {
      if (!response.ok) throw new CompanyLookupError(response.status);
      return response.json().catch(function () {
        throw new CompanyLookupError(502);
      });
    },
    function () {
      throw new CompanyLookupError(0);
    },
  );
}

var COMPANY_REGISTER_URL = SUBMIT_API_ORIGIN + "/api/v1/public/company-register";
function RegisterCallError(status) {
  this.status = status;
}

function fetchCompanyRegister(companyNumber) {
  return fetch(COMPANY_REGISTER_URL + "?number=" + encodeURIComponent(companyNumber)).then(
    function (response) {
      if (!response.ok) throw new RegisterCallError(response.status);
      return response.json().catch(function () {
        throw new RegisterCallError(502);
      });
    },
    function () {
      throw new RegisterCallError(0);
    },
  );
}

// The profile fields the builder reads, one at a time.
function profileForBook(profile) {
  var office = profile.registeredOffice || {};
  return {
    companyNumber: profile.companyNumber,
    companyName: profile.companyName,
    dateOfCreation: profile.dateOfCreation,
    registeredOffice: {
      addressLine1: office.addressLine1,
      addressLine2: office.addressLine2,
      addressLine3: office.addressLine3,
      cityOrTown: office.cityOrTown,
      postalCode: office.postalCode,
    },
    accountsNextPeriodStart: profile.accountsNextPeriodStart,
    accountsNextPeriodEnd: profile.accountsNextPeriodEnd,
    accountsLastPeriodEnd: profile.accountsLastPeriodEnd,
  };
}

// An officer's name, role and appointment date.
function officersForBook(officers) {
  return (officers || []).map(function (officer) {
    return { name: officer.name, officerRole: officer.officerRole, appointedOn: officer.appointedOn };
  });
}

// True when the last filed set starts on the day the company was incorporated.
function isFirstAccounts(profile) {
  return Boolean(profile.dateOfCreation) && profile.accountsLastPeriodStart === profile.dateOfCreation;
}

// The book the register answer builds for a year end, with the engine already loaded. Maps the
// last filed accounts when they are iXBRL; a set that cannot be read gives its
// reason in `unreadable`, as a code with values, and the builder gets no figures. Resolves to { result, lastAccounts, filed, unreadable }.
function buildBookFromRegisterAnswer(engine, answer, yearEnd, resources) {
  return Promise.resolve().then(function () {
    var profile = profileForBook(answer.profile);
    var filed = answer.filedAccounts || { status: "none" };
    var lastAccounts;
    var unreadable;
    if (filed.status === "ixbrl") {
      try {
        lastAccounts = engine.mapIxbrlAccounts(filed.ixbrl, {
          companyNumber: profile.companyNumber,
          periodEnd: profile.accountsLastPeriodEnd,
          regime: "any",
          firstAccounts: isFirstAccounts(answer.profile),
        });
      } catch (error) {
        if (!(error instanceof engine.IxbrlError)) throw error;
        unreadable = { code: error.code, values: error.values };
      }
    }
    return engine
      .buildBookFromRegister(
        { profile: profile, officers: officersForBook(answer.officers), lastAccounts: lastAccounts, periodEnd: yearEnd },
        { resources: resources },
      )
      .then(function (result) {
        return { result: result, lastAccounts: lastAccounts, filed: filed, unreadable: unreadable };
      });
  });
}

// A code that no table here has words for.
function UnknownCodeError(code) {
  this.name = "UnknownCodeError";
  this.code = code;
  this.message = "There are no words for the code " + code;
}

// The words of a code from its table. Throws an UnknownCodeError for a code that the table has not.
function wordsOfCode(table, code, values) {
  if (!Object.prototype.hasOwnProperty.call(table, code)) throw new UnknownCodeError(code);
  return table[code](values);
}

// The words as the page shows them: a code with no words shows as itself.
function wordsOrCode(say, subject) {
  try {
    return say(subject);
  } catch (error) {
    if (error instanceof UnknownCodeError) return error.code;
    throw error;
  }
}

// 1234 as "1,234" and 1234.5 as "1,234.50": the pence show where there are some.
function amountFigure(amount) {
  var digits = Math.round(amount * 100) % 100 === 0 ? 0 : 2;
  return amount.toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

// -1234.5 as "-£1,234.50".
function amountWords(amount) {
  return (Math.round(amount * 100) < 0 ? "-£" : "£") + amountFigure(Math.abs(amount));
}

// The year of a filed set, as a sentence starts with it.
var FILED_YEARS = {
  "current-year": function () {
    return textForReader("spreadsheets.generate.difference-current-year", "Current year");
  },
  "prior-year": function () {
    return textForReader("spreadsheets.generate.difference-prior-year", "Prior year");
  },
};

// The year of a filed set, inside a sentence.
var FILED_YEARS_INSIDE = {
  "current-year": function () {
    return textForReader("spreadsheets.generate.unreadable-current-year", "current-year");
  },
  "prior-year": function () {
    return textForReader("spreadsheets.generate.unreadable-prior-year", "prior-year");
  },
};

// The roles that Companies House gives an officer.
var OFFICER_ROLES = {
  "cic-manager": function () {
    return textForReader("spreadsheets.generate.role-cic-manager", "community interest company manager");
  },
  "corporate-director": function () {
    return textForReader("spreadsheets.generate.role-corporate-director", "corporate director");
  },
  "corporate-llp-designated-member": function () {
    return textForReader(
      "spreadsheets.generate.role-corporate-llp-designated-member",
      "corporate designated member of a limited liability partnership",
    );
  },
  "corporate-llp-member": function () {
    return textForReader("spreadsheets.generate.role-corporate-llp-member", "corporate member of a limited liability partnership");
  },
  "corporate-manager-of-an-eeig": function () {
    return textForReader(
      "spreadsheets.generate.role-corporate-manager-of-an-eeig",
      "corporate manager of a European Economic Interest Grouping",
    );
  },
  "corporate-managing-officer": function () {
    return textForReader("spreadsheets.generate.role-corporate-managing-officer", "corporate managing officer");
  },
  "corporate-member-of-a-management-organ": function () {
    return textForReader("spreadsheets.generate.role-corporate-member-of-a-management-organ", "corporate member of a management organ");
  },
  "corporate-member-of-a-supervisory-organ": function () {
    return textForReader("spreadsheets.generate.role-corporate-member-of-a-supervisory-organ", "corporate member of a supervisory organ");
  },
  "corporate-member-of-an-administrative-organ": function () {
    return textForReader(
      "spreadsheets.generate.role-corporate-member-of-an-administrative-organ",
      "corporate member of an administrative organ",
    );
  },
  "corporate-nominee-director": function () {
    return textForReader("spreadsheets.generate.role-corporate-nominee-director", "corporate nominee director");
  },
  "corporate-nominee-secretary": function () {
    return textForReader("spreadsheets.generate.role-corporate-nominee-secretary", "corporate nominee secretary");
  },
  "corporate-secretary": function () {
    return textForReader("spreadsheets.generate.role-corporate-secretary", "corporate secretary");
  },
  "director": function () {
    return textForReader("spreadsheets.generate.role-director", "director");
  },
  "general-partner-in-a-limited-partnership": function () {
    return textForReader("spreadsheets.generate.role-general-partner-in-a-limited-partnership", "general partner in a limited partnership");
  },
  "judicial-factor": function () {
    return textForReader("spreadsheets.generate.role-judicial-factor", "judicial factor");
  },
  "limited-partner-in-a-limited-partnership": function () {
    return textForReader("spreadsheets.generate.role-limited-partner-in-a-limited-partnership", "limited partner in a limited partnership");
  },
  "llp-designated-member": function () {
    return textForReader("spreadsheets.generate.role-llp-designated-member", "designated member of a limited liability partnership");
  },
  "llp-member": function () {
    return textForReader("spreadsheets.generate.role-llp-member", "member of a limited liability partnership");
  },
  "manager-of-an-eeig": function () {
    return textForReader("spreadsheets.generate.role-manager-of-an-eeig", "manager of a European Economic Interest Grouping");
  },
  "managing-officer": function () {
    return textForReader("spreadsheets.generate.role-managing-officer", "managing officer");
  },
  "member-of-a-management-organ": function () {
    return textForReader("spreadsheets.generate.role-member-of-a-management-organ", "member of a management organ");
  },
  "member-of-a-supervisory-organ": function () {
    return textForReader("spreadsheets.generate.role-member-of-a-supervisory-organ", "member of a supervisory organ");
  },
  "member-of-an-administrative-organ": function () {
    return textForReader("spreadsheets.generate.role-member-of-an-administrative-organ", "member of an administrative organ");
  },
  "nominee-director": function () {
    return textForReader("spreadsheets.generate.role-nominee-director", "nominee director");
  },
  "nominee-secretary": function () {
    return textForReader("spreadsheets.generate.role-nominee-secretary", "nominee secretary");
  },
  "person-authorised-to-accept": function () {
    return textForReader("spreadsheets.generate.role-person-authorised-to-accept", "person authorised to accept service");
  },
  "person-authorised-to-represent": function () {
    return textForReader("spreadsheets.generate.role-person-authorised-to-represent", "person authorised to represent the company");
  },
  "person-authorised-to-represent-and-accept": function () {
    return textForReader(
      "spreadsheets.generate.role-person-authorised-to-represent-and-accept",
      "person authorised to represent the company and accept service",
    );
  },
  "receiver-and-manager": function () {
    return textForReader("spreadsheets.generate.role-receiver-and-manager", "receiver and manager");
  },
  "secretary": function () {
    return textForReader("spreadsheets.generate.role-secretary", "secretary");
  },
};

function officerRoleWords(role) {
  return role ? wordsOfCode(OFFICER_ROLES, role) : textForReader("spreadsheets.generate.difference-no-role", "no role");
}

// Why the book leaves one officer out. The officer carries the places of the officers sheet.
var OFFICER_REASONS = {
  role: function (officer) {
    return textForReader("spreadsheets.generate.difference-officer-role", "{name} ({role}) holds a role the book does not carry", {
      name: officer.name,
      role: wordsOrCode(officerRoleWords, officer.role),
    });
  },
  places: function (officer) {
    return textForReader(
      "spreadsheets.generate.difference-officer-places",
      "{name} ({role}) is past the {count} places of the officers sheet",
      { name: officer.name, role: wordsOrCode(officerRoleWords, officer.role), count: officer.places },
    );
  },
};

// One holding, as its class, its holder and its number of shares.
function holdingWords(holding) {
  return textForReader("spreadsheets.generate.difference-holding", "{shareClass}, {holder}, {shares}", {
    shareClass:
      holding.shareClass === null
        ? textForReader("spreadsheets.generate.difference-holding-no-class", "unnamed class")
        : holding.shareClass,
    holder: holding.holder === null ? textForReader("spreadsheets.generate.difference-holding-no-name", "no holder named") : holding.holder,
    shares:
      holding.shares === null
        ? textForReader("spreadsheets.generate.difference-holding-no-shares", "no number of shares")
        : Number(holding.shares) === 1
          ? textForReader("spreadsheets.generate.difference-holding-shares-one", "{count} share", { count: holding.shares })
          : textForReader("spreadsheets.generate.difference-holding-shares", "{count} shares", { count: holding.shares }),
  });
}

// Why the book leaves one holding out.
var HOLDING_REASONS = {
  "class": function (holding) {
    return textForReader(
      "spreadsheets.generate.difference-holding-class",
      "The book leaves out a holding: {holding}, in a class the book does not carry.",
      { holding: holdingWords(holding) },
    );
  },
  "not-whole": function (holding) {
    return textForReader(
      "spreadsheets.generate.difference-holding-not-whole",
      "The book leaves out a holding: {holding}, not a whole number of shares.",
      { holding: holdingWords(holding) },
    );
  },
  "no-holder": function (holding) {
    return textForReader(
      "spreadsheets.generate.difference-holding-no-holder",
      "The book leaves out a holding: {holding}, with no holder.",
      { holding: holdingWords(holding) },
    );
  },
  "places": function (holding) {
    return textForReader(
      "spreadsheets.generate.difference-holding-places",
      "The book leaves out a holding: {holding}, past the {count} places of the register of members.",
      { holding: holdingWords(holding), count: holding.places },
    );
  },
};

// The classes whose members the book holds, when a company has more than one share class.
var SHARE_CLASSES_CARRIED = {
  "every-class": function (count) {
    return textForReader(
      "spreadsheets.generate.difference-share-classes-every",
      "The company has {count} share classes and the book states one nominal value, so it holds the members of every class.",
      { count: count },
    );
  },
  "largest-class": function (count) {
    return textForReader(
      "spreadsheets.generate.difference-share-classes-largest",
      "The company has {count} share classes and the book states one nominal value, so it holds the members of the class with the largest nominal value.",
      { count: count },
    );
  },
};

// Why the book lists no members.
var NO_MEMBERS_REASONS = {
  "no-capital": function (hasPackage) {
    return hasPackage
      ? textForReader(
          "spreadsheets.generate.difference-no-capital-package",
          "There is no statement of capital to give the value of each share, so the book lists no members. Add them to the register of members in the spreadsheet package.",
        )
      : textForReader(
          "spreadsheets.generate.difference-no-capital",
          "There is no statement of capital to give the value of each share, so the book lists no members.",
        );
  },
  "not-looked-up": function (hasPackage) {
    return hasPackage
      ? textForReader(
          "spreadsheets.generate.difference-no-members-package",
          "The shareholders were not looked up, so the book lists no members. Add them to the register of members in the spreadsheet package.",
        )
      : textForReader("spreadsheets.generate.difference-no-members", "The shareholders were not looked up, so the book lists no members.");
  },
};

function filedYearWords(year) {
  return wordsOfCode(FILED_YEARS, year);
}

function filedYearInsideWords(year) {
  return wordsOfCode(FILED_YEARS_INSIDE, year);
}

// The sentence of each difference between the register or a filed set and the book, by its code.
var DIFFERENCES = {
  "corporation-tax-owed": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-corporation-tax-owed",
      "{year}: the book owes {bookAmount} Corporation Tax and the file {fileAmount}.",
      {
        year: wordsOrCode(filedYearWords, values.year),
        bookAmount: amountWords(values.bookAmount),
        fileAmount: amountWords(values.fileAmount),
      },
    );
  },
  "corporation-tax-worked": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-corporation-tax-worked",
      "{year}: the book works {bookAmount} Corporation Tax; the file states {fileAmount}. The accounts filed keep the file's figure.",
      {
        year: wordsOrCode(filedYearWords, values.year),
        bookAmount: amountWords(values.bookAmount),
        fileAmount: amountWords(values.fileAmount),
      },
    );
  },
  "depreciation": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-depreciation",
      "{year}: a depreciation charge of {amount} falls on no asset held at the start of the year.",
      { year: wordsOrCode(filedYearWords, values.year), amount: amountWords(values.amount) },
    );
  },
  "disposal": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-disposal",
      "{year}: a disposal of {amount} net book value at no proceeds is not posted.",
      { year: wordsOrCode(filedYearWords, values.year), amount: amountWords(values.amount) },
    );
  },
  "fixed-assets-fall": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-fixed-assets-fall",
      "{year}: fixed assets fall by {amount} more than the charge and the disposals in the fixed asset note.",
      { year: wordsOrCode(filedYearWords, values.year), amount: amountWords(values.amount) },
    );
  },
  "fixed-assets-opening": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-fixed-assets-opening",
      "{year}: the fixed asset note opens at a net book value of {noteValue} and the prior-year balance sheet states fixed assets of {balanceSheetValue}; the opening journal posts the gap of {gap} to the profit and loss account.",
      {
        year: wordsOrCode(filedYearWords, values.year),
        noteValue: amountWords(values.noteValue),
        balanceSheetValue: amountWords(values.balanceSheetValue),
        gap: amountWords(values.gap),
      },
    );
  },
  "net-assets": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-net-assets",
      "{year}: the book's net assets are {bookAmount} and the file's {fileAmount}.",
      {
        year: wordsOrCode(filedYearWords, values.year),
        bookAmount: amountWords(values.bookAmount),
        fileAmount: amountWords(values.fileAmount),
      },
    );
  },
  "profit-and-loss": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-profit-and-loss",
      "{year}: the book's profit and loss account is {bookAmount} and the file's {fileAmount}.",
      {
        year: wordsOrCode(filedYearWords, values.year),
        bookAmount: amountWords(values.bookAmount),
        fileAmount: amountWords(values.fileAmount),
      },
    );
  },
  "profit-before-tax": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-profit-before-tax",
      "{year}: the book's profit before tax is {bookAmount} and the file's {fileAmount}.",
      {
        year: wordsOrCode(filedYearWords, values.year),
        bookAmount: amountWords(values.bookAmount),
        fileAmount: amountWords(values.fileAmount),
      },
    );
  },
  "stocks": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-stocks",
      "{year}: the file states a change in stocks of {change} and its balance sheets a stock movement of {movement}.",
      { year: wordsOrCode(filedYearWords, values.year), change: amountWords(values.change), movement: amountWords(values.movement) },
    );
  },
  "capital": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-capital",
      "The filed accounts show £{filed} called up share capital and the statement of capital £{stated}. The opening balance takes the filed figure; shares issued or bought back after the year end are a line in the new period.",
      { filed: amountFigure(values.filed), stated: amountFigure(values.stated) },
    );
  },
  "capital-currency": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-capital-currency",
      "The statement of capital is in {currency}, not GBP, so the book carries no members.",
      { currency: values.currency },
    );
  },
  "first-period": function (values) {
    return values.issued === null
      ? textForReader("spreadsheets.generate.difference-first-period", "The company has filed no accounts, so the book starts empty.")
      : textForReader(
          "spreadsheets.generate.difference-first-period-issued",
          "The company has filed no accounts, so the book starts empty. The statement of capital gives £{issued} share capital issued; post it on the incorporation date.",
          { issued: amountFigure(values.issued) },
        );
  },
  "holding-left-out": function (values) {
    return wordsOfCode(HOLDING_REASONS, values.reason, values);
  },
  "no-figures": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-no-figures",
      "The register holds accounts to {date}, but no figures could be read from them. Type the opening balances from the filed accounts.",
      { date: formatIsoDate(values.date) },
    );
  },
  "no-members": function (values) {
    return wordsOfCode(NO_MEMBERS_REASONS, values.reason, values.hasPackage);
  },
  "officers-left-out": function (values) {
    var left = {
      count: values.officers.length,
      officers: values.officers
        .map(function (officer) {
          return wordsOfCode(OFFICER_REASONS, officer.reason, { name: officer.name, role: officer.role, places: values.places });
        })
        .join("; "),
    };
    return left.count === 1
      ? textForReader("spreadsheets.generate.difference-officers-left-out-one", "The book leaves out {count} officer: {officers}.", left)
      : textForReader("spreadsheets.generate.difference-officers-left-out", "The book leaves out {count} officers: {officers}.", left);
  },
  "period": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-period",
      "The period runs {start} to {end}, which is not twelve whole months. The book file is available; the spreadsheet package is not.",
      { start: formatIsoDate(values.start), end: formatIsoDate(values.end) },
    );
  },
  "periods-between": function (values) {
    var dates = {
      end: formatIsoDate(values.end),
      nextEnd: formatIsoDate(values.nextEnd),
      from: formatIsoDate(values.from),
      to: formatIsoDate(values.to),
    };
    if (values.accountsEnd === null) {
      return textForReader(
        "spreadsheets.generate.difference-periods-between-no-figures",
        "The book ends {end}, after the register's next period end {nextEnd}. The register has no accounts from {from} to {to}, so type the opening balances at {to}.",
        dates,
      );
    }
    dates.accountsEnd = formatIsoDate(values.accountsEnd);
    return textForReader(
      "spreadsheets.generate.difference-periods-between-opening",
      "The book ends {end}, after the register's next period end {nextEnd}. The opening balances are those of the accounts to {accountsEnd}, the last on the register, so what the company did from {from} to {to} is not in them. Correct them from the accounts of that time.",
      dates,
    );
  },
  "share-classes": function (values) {
    return wordsOfCode(SHARE_CLASSES_CARRIED, values.carried, values.count);
  },
  "shareholders-date": function (values) {
    return values.date === null
      ? textForReader(
          "spreadsheets.generate.difference-shareholders-no-date",
          "The members are stated as at a date the register does not give; shares issued, bought back or transferred since are not in the book.",
        )
      : textForReader(
          "spreadsheets.generate.difference-shareholders-date",
          "The members are stated as at {date}; shares issued, bought back or transferred since are not in the book.",
          { date: formatIsoDate(values.date) },
        );
  },
  "shareholdings-total": function (values) {
    return textForReader(
      "spreadsheets.generate.difference-shareholdings-total",
      "The holdings of the {shareClass} shares add up to {held} and the statement of capital gives {stated}.",
      { shareClass: values.shareClass, held: values.held, stated: values.stated },
    );
  },
};

// The sentence of each refusal to build the book, by its code.
var REGISTER_REFUSALS = {
  "accounts-of-other-company": function (values) {
    return textForReader(
      "spreadsheets.generate.refusal-accounts-of-other-company",
      "The filed accounts are for company {filedNumber}, not {companyNumber}.",
      { filedNumber: values.filedNumber, companyNumber: values.companyNumber },
    );
  },
  "accounts-period-end": function (values) {
    return textForReader(
      "spreadsheets.generate.refusal-accounts-period-end",
      "The filed accounts end {filedEnd}; the next period starts {start}, so they must end {expectedEnd}.",
      { filedEnd: formatIsoDate(values.filedEnd), start: formatIsoDate(values.start), expectedEnd: formatIsoDate(values.expectedEnd) },
    );
  },
  "company-name-missing": function () {
    return textForReader("spreadsheets.generate.refusal-company-name-missing", "Companies House gives no name for this company.");
  },
  "company-number-format": function (values) {
    return textForReader(
      "spreadsheets.generate.refusal-company-number-format",
      "The company number {companyNumber} is not eight digits or two letters and six digits.",
      { companyNumber: values.companyNumber },
    );
  },
  "company-number-missing": function () {
    return textForReader("spreadsheets.generate.refusal-company-number-missing", "Companies House gives no number for this company.");
  },
  "period-end-before-register": function (values) {
    return textForReader(
      "spreadsheets.generate.refusal-period-end-before-register",
      "The period end {periodEnd} is before the register's next period end {nextEnd}.",
      { periodEnd: formatIsoDate(values.periodEnd), nextEnd: formatIsoDate(values.nextEnd) },
    );
  },
  "period-end-format": function (values) {
    return textForReader("spreadsheets.generate.refusal-period-end-format", "The period end {periodEnd} is not a date.", {
      periodEnd: values.periodEnd,
    });
  },
  "period-end-missing": function () {
    return textForReader("spreadsheets.generate.refusal-period-end-missing", "The register gives no end for the next accounting period.");
  },
  "period-reversed": function (values) {
    return textForReader("spreadsheets.generate.refusal-period-reversed", "The period starts {start}, after its end {end}.", {
      start: formatIsoDate(values.start),
      end: formatIsoDate(values.end),
    });
  },
  "period-start-missing": function () {
    return textForReader(
      "spreadsheets.generate.refusal-period-start-missing",
      "The register gives no start for the next accounting period.",
    );
  },
  "profile-missing": function () {
    return textForReader("spreadsheets.generate.refusal-profile-missing", "Companies House gives no details of this company.");
  },
  "tax-rates-not-loaded": function (values) {
    return textForReader(
      "spreadsheets.generate.refusal-tax-rates-not-loaded",
      "The tax rates for the year ended {end} did not load. Check your connection, then try again.",
      { end: formatIsoDate(values.end) },
    );
  },
  "tax-year-missing": function (values) {
    return textForReader(
      "spreadsheets.generate.refusal-tax-year-missing",
      "The package builder has no tax rates for the year ended {end}.",
      { end: formatIsoDate(values.end) },
    );
  },
};

function refusalWords(error) {
  return wordsOfCode(REGISTER_REFUSALS, error.code, error.values);
}

// A date as an accounts file states it, in words when it is a whole date.
function statedDateWords(date) {
  return isIsoDate(date) ? formatIsoDate(date) : date;
}

// A file of the accounts of one size of company where the other is taken, by the size that is taken.
var OTHER_REGIMES = {
  micro: function () {
    return textForReader(
      "spreadsheets.generate.unreadable-regime-small",
      "This file is a small company's accounts; this page takes a micro-entity's accounts.",
    );
  },
  small: function () {
    return textForReader(
      "spreadsheets.generate.unreadable-regime-micro",
      "This file is a micro-entity's accounts; this page takes a small company's accounts.",
    );
  },
};

// A name in a filed set whose prefix is not declared, by what it names.
var UNDECLARED_PREFIXES = {
  format: function (text) {
    return textForReader("spreadsheets.generate.unreadable-prefix-format", "The file has a format ‘{text}’ whose prefix is not declared.", {
      text: text,
    });
  },
  member: function (text) {
    return textForReader(
      "spreadsheets.generate.unreadable-prefix-member",
      "The file has a dimension member ‘{text}’ whose prefix is not declared.",
      { text: text },
    );
  },
  measure: function (text) {
    return textForReader(
      "spreadsheets.generate.unreadable-prefix-measure",
      "The file has a measure ‘{text}’ whose prefix is not declared.",
      { text: text },
    );
  },
  concept: function (text) {
    return textForReader(
      "spreadsheets.generate.unreadable-prefix-concept",
      "The file has a concept name ‘{text}’ whose prefix is not declared.",
      { text: text },
    );
  },
};

// A line of a profit and loss account that its own lines do not make.
var PROFIT_LINES = {
  "gross-profit": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-gross-profit",
      "The {year} gross profit of {stated} differs from the lines that make it, which give {worked}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), stated: amountWords(values.stated), worked: amountWords(values.worked) },
    );
  },
  "operating-profit": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-operating-profit",
      "The {year} operating profit of {stated} differs from the lines that make it, which give {worked}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), stated: amountWords(values.stated), worked: amountWords(values.worked) },
    );
  },
  "profit-before-tax": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-profit-before-tax",
      "The {year} profit before tax of {stated} differs from the lines that make it, which give {worked}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), stated: amountWords(values.stated), worked: amountWords(values.worked) },
    );
  },
  "profit-for-year": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-profit-for-year",
      "The {year} profit for the year of {stated} differs from the lines that make it, which give {worked}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), stated: amountWords(values.stated), worked: amountWords(values.worked) },
    );
  },
};

// Why a filed set could not be read, by the code of the reader's refusal.
var UNREADABLE_REASONS = {
  "accounts-alone": function () {
    return textForReader("spreadsheets.generate.unreadable-accounts-alone", "Open the accounts files on their own.");
  },
  "balance-capital-and-reserves": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-balance-capital-and-reserves",
      "The {year} balance sheet does not balance: fixed assets plus current assets less creditors is {worked}, the file states capital and reserves of {stated}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), worked: amountWords(values.worked), stated: amountWords(values.stated) },
    );
  },
  "balance-net-assets": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-balance-net-assets",
      "The {year} balance sheet does not balance: fixed assets plus current assets less creditors is {worked}, the file states net assets of {stated}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), worked: amountWords(values.worked), stated: amountWords(values.stated) },
    );
  },
  "capital-and-reserves-lines": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-capital-and-reserves-lines",
      "The {year} capital and reserves of {stated} differ from the lines under it, which add up to {lines}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), stated: amountWords(values.stated), lines: amountWords(values.lines) },
    );
  },
  "companies-differ": function (values) {
    return textForReader("spreadsheets.generate.unreadable-companies-differ", "The files are for different companies ({numbers}).", {
      numbers: values.numbers.join(", "),
    });
  },
  "context-incomplete": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-context-incomplete",
      "The file has a context (‘{id}’) with no entity or period.",
      { id: values.id },
    );
  },
  "contexts-differ": function (values) {
    return textForReader("spreadsheets.generate.unreadable-contexts-differ", "The files define the context ‘{id}’ differently.", {
      id: values.id,
    });
  },
  "creditors-lines": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-creditors-lines",
      "The {year} creditors within one year of {stated} differ from the lines under it, which add up to {lines}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), stated: amountWords(values.stated), lines: amountWords(values.lines) },
    );
  },
  "creditors-no-maturity": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-creditors-no-maturity",
      "{year}: the creditors of {amount} state no maturity, and the file's net current assets and total assets less current liabilities do not place them within one year.",
      { year: wordsOrCode(filedYearWords, values.year), amount: amountWords(values.amount) },
    );
  },
  "current-assets-lines": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-current-assets-lines",
      "The {year} current assets of {stated} differ from the lines under it, which add up to {lines}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), stated: amountWords(values.stated), lines: amountWords(values.lines) },
    );
  },
  "date-format": function (values) {
    return textForReader("spreadsheets.generate.unreadable-date-format", "The date ‘{text}’ does not fit the format ‘{format}’.", {
      text: values.text,
      format: values.format,
    });
  },
  "dormant": function () {
    return textForReader("spreadsheets.generate.unreadable-dormant", "This file is for a dormant company; use the dormant accounts page.");
  },
  "fact-context-missing": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-fact-context-missing",
      "The fact {fact} refers to the context ‘{context}’, which the file does not define.",
      { fact: values.fact, context: values.context },
    );
  },
  "fact-currency": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-fact-currency",
      "The fact {fact} is stated in {unit}; DIYA-GL reads pounds sterling (GBP), shares and pure numbers.",
      { fact: values.fact, unit: values.unit },
    );
  },
  "fact-stated-twice": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-fact-stated-twice",
      "{fact} is stated twice for the same period with different values ({first} and {second}).",
      { fact: values.fact, first: values.first, second: values.second },
    );
  },
  "fact-unit-missing": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-fact-unit-missing",
      "The fact {fact} refers to the unit ‘{unit}’, which the file does not define.",
      { fact: values.fact, unit: values.unit },
    );
  },
  "format-unknown": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-format-unknown",
      "The file uses the format ‘{format}’, which DIYA-GL does not read.",
      { format: values.format },
    );
  },
  "format-unregistered": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-format-unregistered",
      "The file uses the format ‘{format}’, which is not in a transformation registry DIYA-GL reads.",
      { format: values.format },
    );
  },
  "instance-in-set": function (values) {
    return values.name === null
      ? textForReader(
          "spreadsheets.generate.unreadable-instance-in-set-unnamed",
          "One of the files is an XBRL instance; an instance is one file.",
        )
      : textForReader("spreadsheets.generate.unreadable-instance-in-set", "‘{name}’ is an XBRL instance; an instance is one file.", {
          name: values.name,
        });
  },
  "languages-companies-differ": function () {
    return textForReader(
      "spreadsheets.generate.unreadable-languages-companies-differ",
      "The English and Welsh accounts are for different companies.",
    );
  },
  "languages-figures-differ": function (values) {
    return textForReader("spreadsheets.generate.unreadable-languages-figures-differ", "The English and Welsh accounts differ at {fact}.", {
      fact: values.fact,
    });
  },
  "languages-periods-differ": function () {
    return textForReader(
      "spreadsheets.generate.unreadable-languages-periods-differ",
      "The English and Welsh accounts are for different periods.",
    );
  },
  "net-assets-and-capital-differ": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-net-assets-and-capital-differ",
      "The {year} net assets ({netAssets}) differ from capital and reserves ({capitalAndReserves}).",
      {
        year: wordsOrCode(filedYearInsideWords, values.year),
        netAssets: amountWords(values.netAssets),
        capitalAndReserves: amountWords(values.capitalAndReserves),
      },
    );
  },
  "net-current-assets": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-net-current-assets",
      "The {year} net current assets are stated as {stated}; current assets less creditors within one year give {worked}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), stated: amountWords(values.stated), worked: amountWords(values.worked) },
    );
  },
  "no-balance-sheet": function () {
    return textForReader("spreadsheets.generate.unreadable-no-balance-sheet", "This file has no balance sheet for its own year.");
  },
  "no-default-target": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-no-default-target",
      "The set has no facts for the default target; its facts are for the targets {targets}.",
      { targets: values.targets.join(", ") },
    );
  },
  "no-file": function () {
    return textForReader("spreadsheets.generate.unreadable-no-file", "There is no file to read.");
  },
  "no-period": function () {
    return textForReader("spreadsheets.generate.unreadable-no-period", "This file states no accounting period.");
  },
  "no-prior-year-balance-sheet": function () {
    return textForReader(
      "spreadsheets.generate.unreadable-no-prior-year-balance-sheet",
      "This file has no prior-year balance sheet; both years are needed unless the company is new.",
    );
  },
  "not-dormant": function () {
    return textForReader(
      "spreadsheets.generate.unreadable-not-dormant",
      "This file is not for a dormant company; the dormant accounts page takes a dormant company's file.",
    );
  },
  "not-ixbrl": function (values) {
    return values.name === null
      ? textForReader("spreadsheets.generate.unreadable-not-ixbrl-unnamed", "This file is not an Inline XBRL document or an XBRL instance.")
      : textForReader("spreadsheets.generate.unreadable-not-ixbrl", "‘{name}’ is not an Inline XBRL document or an XBRL instance.", {
          name: values.name,
        });
  },
  "number-format": function (values) {
    return textForReader("spreadsheets.generate.unreadable-number-format", "The number ‘{text}’ does not fit the format ‘{format}’.", {
      text: values.text,
      format: values.format,
    });
  },
  "other-company": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-other-company",
      "This file is for company {companyNumber}; the company looked up is {expectedNumber}.",
      { companyNumber: values.companyNumber, expectedNumber: values.expectedNumber },
    );
  },
  "other-period-end": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-other-period-end",
      "This file's accounts end on {end}; they were expected to end on {expectedEnd}.",
      { end: statedDateWords(values.end), expectedEnd: statedDateWords(values.expectedEnd) },
    );
  },
  "other-period-start": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-other-period-start",
      "This file's accounts start on {start}; they were expected to start on {expectedStart}.",
      { start: statedDateWords(values.start), expectedStart: statedDateWords(values.expectedStart) },
    );
  },
  "other-regime": function (values) {
    return wordsOfCode(OTHER_REGIMES, values.expectedRegime);
  },
  "prefix-undeclared": function (values) {
    return wordsOfCode(UNDECLARED_PREFIXES, values.kind, values.text);
  },
  "profit-and-loss-one-year": function () {
    return textForReader(
      "spreadsheets.generate.unreadable-profit-and-loss-one-year",
      "This file has a profit and loss account for one year but not the other; both years are needed unless the company is new.",
    );
  },
  "profit-lines": function (values) {
    return wordsOfCode(PROFIT_LINES, values.line, values);
  },
  "set-contexts-elsewhere": function () {
    return textForReader(
      "spreadsheets.generate.unreadable-set-contexts-elsewhere",
      "This file is one part of a document set: its contexts are in another file. Open all the files of the set together, or the zip.",
    );
  },
  "set-fact-continues": function () {
    return textForReader(
      "spreadsheets.generate.unreadable-set-fact-continues",
      "This file is one part of a document set: a fact continues in another file. Open all the files of the set together, or the zip.",
    );
  },
  "suite-date": function (values) {
    return values.date === null
      ? textForReader(
          "spreadsheets.generate.unreadable-suite-no-date",
          "This file uses the UK GAAP taxonomy and gives no date for it; the suite that can be read is the one of {readDate}.",
          { readDate: statedDateWords(values.readDate) },
        )
      : textForReader(
          "spreadsheets.generate.unreadable-suite-date",
          "This file uses the UK GAAP taxonomy of {date}; the suite that can be read is the one of {readDate}.",
          { date: statedDateWords(values.date), readDate: statedDateWords(values.readDate) },
        );
  },
  "suite-not-read": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-suite-not-read",
      "This file uses the {suite} taxonomy; only FRS 102 and FRS 105 accounts can be read.",
      { suite: values.suite },
    );
  },
  "suites-differ": function (values) {
    return textForReader("spreadsheets.generate.unreadable-suites-differ", "The files name different taxonomy suites ({suites}).", {
      suites: values.suites.join(", "),
    });
  },
  "tax-tables-missing": function (values) {
    return textForReader("spreadsheets.generate.unreadable-tax-tables-missing", "DIYA-GL has no tax tables for the year ended {end}.", {
      end: statedDateWords(values.end),
    });
  },
  "total-assets-less-current-liabilities": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-total-assets-less-current-liabilities",
      "The {year} total assets less current liabilities are stated as {stated}; the lines give {worked}.",
      { year: wordsOrCode(filedYearInsideWords, values.year), stated: amountWords(values.stated), worked: amountWords(values.worked) },
    );
  },
  "units-differ": function (values) {
    return textForReader("spreadsheets.generate.unreadable-units-differ", "The files define the unit ‘{id}’ differently.", {
      id: values.id,
    });
  },
  "xml-malformed": function () {
    return textForReader("spreadsheets.generate.unreadable-xml-malformed", "The file is not well-formed XML.");
  },
  "zip-folder-of-several": function (values) {
    return textForReader(
      "spreadsheets.generate.unreadable-zip-folder-of-several",
      "The zip holds more than one accounts file in ‘{directory}/’; a package folder holds one.",
      { directory: values.directory },
    );
  },
  "zip-folder-unknown": function () {
    return textForReader(
      "spreadsheets.generate.unreadable-zip-folder-unknown",
      "The zip holds accounts in a folder DIYA-GL does not recognise; open the accounts file on its own.",
    );
  },
  "zip-no-own-accounts": function () {
    return textForReader(
      "spreadsheets.generate.unreadable-zip-no-own-accounts",
      "The zip holds several folders and none is the company's own accounts; open the accounts file on its own.",
    );
  },
};

function unreadableWords(error) {
  return wordsOfCode(UNREADABLE_REASONS, error.code, error.values);
}

function differenceWords(difference) {
  return wordsOfCode(DIFFERENCES, difference.code, difference.values);
}

// The address of the DIYA-GL Ltd page under DIY Accounting Submit's /accounting/, which looks the
// company up and, with a year end, opens its book for that period. The person signs in there.
function newBookFromCompanyLink(companyNumber, yearEnd) {
  var query = "?new=1&company=" + encodeURIComponent(companyNumber);
  if (yearEnd) query += "&yearEnd=" + encodeURIComponent(yearEnd);
  return "https://submit.diyaccounting.co.uk/accounting/ltd.html" + query;
}

// The company number and the optional year end a link carries, or null when it names no company.
function companyFromLinkParams(params) {
  var number = (params.get("company") || "").trim().toUpperCase();
  if (!/^([0-9]{8}|[A-Z]{2}[0-9]{6})$/.test(number)) return null;
  var yearEnd = params.get("yearEnd");
  return { companyNumber: number, yearEnd: isIsoDate(yearEnd) ? yearEnd : null };
}
