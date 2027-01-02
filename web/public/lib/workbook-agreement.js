// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/workbook-agreement.js
// What a page says of a spreadsheet whose own accounts are not the figures that its entries give: each figure that
// differs, with the workbook's value and the one worked out, and each row that the DIYA-GL book leaves out or counts in a
// general account. The figures and the rows are the diya-gl package's, and it gives the reason of a row as a code and values.

import { siteText } from "./engine-words.js";
import { longDateText } from "./long-period.js";
import { tenLines } from "./ten-lines.js";

const money = (amount) =>
  `${amount < 0 ? "-" : ""}£${Math.abs(amount).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const refundOf = (amount) => siteText("workbook.tax-refund", "a refund of tax of {amount}", { amount: money(-amount) });

// Each figure as a sentence says it, by the package's name for it. A figure below nil has a name of its own where it has one.
const FIGURES = {
  "Turnover": (amount) => siteText("workbook.turnover", "turnover of {amount}", { amount: money(amount) }),
  "Cost of sales": (amount) => siteText("workbook.cost-of-sales", "a cost of sales of {amount}", { amount: money(amount) }),
  "Other direct costs": (amount) => siteText("workbook.other-direct-costs", "other direct costs of {amount}", { amount: money(amount) }),
  "Expenses": (amount) => siteText("workbook.expenses", "expenses of {amount}", { amount: money(amount) }),
  "Profit before tax": (amount) =>
    amount < 0
      ? siteText("workbook.loss", "a loss before tax of {amount}", { amount: money(-amount) })
      : siteText("workbook.profit", "a profit before tax of {amount}", { amount: money(amount) }),
  "Income tax and National Insurance": (amount) =>
    amount < 0
      ? refundOf(amount)
      : siteText("workbook.income-tax", "Income Tax and National Insurance of {amount}", { amount: money(amount) }),
  "Tax": (amount) =>
    amount < 0 ? refundOf(amount) : siteText("workbook.corporation-tax", "Corporation Tax of {amount}", { amount: money(amount) }),
  "Net assets": (amount) =>
    amount < 0
      ? siteText("workbook.net-liabilities", "net liabilities of {amount}", { amount: money(-amount) })
      : siteText("workbook.net-assets", "net assets of {amount}", { amount: money(amount) }),
};
const HAS_A_NAME_BELOW_NIL = new Set(["Profit before tax", "Income tax and National Insurance", "Tax", "Net assets"]);

// A figure that the workbook shows an error for, by the package's name for it.
const NAMES = {
  "Turnover": () => siteText("workbook.name-turnover", "turnover"),
  "Cost of sales": () => siteText("workbook.name-cost-of-sales", "the cost of sales"),
  "Other direct costs": () => siteText("workbook.name-other-direct-costs", "other direct costs"),
  "Expenses": () => siteText("workbook.name-expenses", "expenses"),
  "Profit before tax": () => siteText("workbook.name-profit", "the profit before tax"),
  "Income tax and National Insurance": () => siteText("workbook.name-income-tax", "Income Tax and National Insurance"),
  "Tax": () => siteText("workbook.name-corporation-tax", "Corporation Tax"),
  "Net assets": () => siteText("workbook.name-net-assets", "net assets"),
};

function figureSentence({ name, workbook, error, ours }) {
  if (error !== undefined) {
    return siteText("workbook.figure-error", "Your workbook shows the error {error} for {name}. We work it out as {ours}.", {
      error,
      name: NAMES[name](),
      ours: money(ours),
    });
  }
  const inWords = FIGURES[name];
  const changesName = HAS_A_NAME_BELOW_NIL.has(name) && workbook < 0 !== ours < 0;
  const amount = HAS_A_NAME_BELOW_NIL.has(name) ? Math.abs(ours) : ours;
  return siteText("workbook.figure-differs", "Your workbook shows {workbook}. We work it out as {ours}.", {
    workbook: inWords(workbook),
    ours: changesName ? inWords(ours) : money(amount),
  });
}

const GENERAL_ACCOUNTS = {
  "other-expenses": () => siteText("workbook.account-other-expenses", "other expenses"),
  "first-kind-of-sale": () => siteText("workbook.account-first-sales", "the first kind of sale"),
  "other-direct-costs": () => siteText("workbook.account-direct-costs", "other direct costs"),
};
const withAccount = (values) => ({ ...values, account: GENERAL_ACCOUNTS[values.account]() });

// Why a row is left out, or counts in a general account, by the package's code for it.
export const ROW_REASONS = {
  "column-total": () => siteText("workbook.reason-total", "its amount adds up other rows of the column"),
  "below-last-row": (values) => siteText("workbook.reason-below", "it is below row {lastRow}, the last row that the sheet adds up", values),
  "no-date": () => siteText("workbook.reason-no-date", "it has no date"),
  "date-not-a-date": (values) => siteText("workbook.reason-date-words", "its date is “{typed}”, which is not a date", values),
  "no-amount": () => siteText("workbook.reason-no-amount", "it has a date and no amount"),
  "amount-not-a-number": (values) => siteText("workbook.reason-amount-words", "its amount is “{typed}”, which is not a number", values),
  "column-not-a-number": (values) =>
    siteText("workbook.reason-column-words", "column {column} holds “{typed}”, which is not a number", values),
  "no-place-on-row": (values) =>
    siteText("workbook.reason-no-place", "the row “{caption}” has no place for a figure in this column", values),
  "no-day": () => siteText("workbook.reason-no-day", "the sheet has no day in column B of this row"),
  "no-letter": (values) => siteText("workbook.reason-no-letter", "it has no letter, so it counts in {account}", withAccount(values)),
  "unknown-letter": (values) =>
    siteText(
      "workbook.reason-letter",
      "its letter is “{letter}”, which the sheet does not have, so it counts in {account}",
      withAccount(values),
    ),
  "final-trading-date": ({ date }) =>
    siteText("workbook.reason-final-date", "its final date of trading, {date}, is not in the book", { date: longDateText(date) }),
  "final-trading-date-not-a-date": (values) =>
    siteText("workbook.reason-final-date-words", "its final date of trading, “{typed}”, is not in the book", values),
};

function create(tag, attributes, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

// The sales and purchases workbooks of a package hold each amount with its VAT.
const HOLDS_AMOUNTS_WITH_VAT = new Set(["Sales.xlsx", "Purchases.xlsx"]);
const amountOfRow = (file, amount) =>
  HOLDS_AMOUNTS_WITH_VAT.has(file) ? siteText("workbook.amount-with-vat", "{amount} with VAT", { amount: money(amount) }) : money(amount);

function rowItem({ file, sheet, row, amount, code, values }) {
  const place =
    amount === null
      ? siteText("workbook.row", "{file}, sheet {sheet}, row {row}: ", { file, sheet, row })
      : siteText("workbook.row-amount", "{file}, sheet {sheet}, row {row}, {amount}: ", {
          file,
          sheet,
          row,
          amount: amountOfRow(file, amount),
        });
  return create("li", {}, place, ROW_REASONS[code](values));
}

const listOf = (items) => create("ul", {}, ...tenLines(items, (text) => create("li", {}, text)));

function rowsPart(rows, one, many) {
  if (rows.length === 0) return [];
  return [create("p", {}, rows.length === 1 ? one() : many({ count: rows.length })), listOf(rows.map(rowItem))];
}

const isInBook = ({ counted }) => counted === true;
const isFinalTradingDate = ({ code }) => code === "final-trading-date";
const isRowLeftOut = (row) => !isInBook(row) && !isFinalTradingDate(row);

// The rows stand first, because a row that is left out changes the figures that the person files.
function leftOutPart(leftOut, form) {
  const absent = leftOut.filter(isRowLeftOut);
  const inForm = [
    () =>
      siteText(
        "workbook.left-out-one",
        "1 row of your workbook is not in this form, so its figures can be too low or too high. Correct the row in your spreadsheet and load it again:",
      ),
    (values) =>
      siteText(
        "workbook.left-out",
        "{count} rows of your workbook are not in this form, so its figures can be too low or too high. Correct the rows in your spreadsheet and load it again:",
        values,
      ),
  ];
  const inBook = [
    () =>
      siteText(
        "workbook.left-out-book-one",
        "1 row of your workbook is not in the DIYA-GL book, so its figures can be too low or too high. Correct the row in your spreadsheet and load it again:",
      ),
    (values) =>
      siteText(
        "workbook.left-out-book",
        "{count} rows of your workbook are not in the DIYA-GL book, so its figures can be too low or too high. Correct the rows in your spreadsheet and load it again:",
        values,
      ),
  ];
  return [
    ...rowsPart(absent, ...(form === "book" ? inBook : inForm)),
    ...rowsPart(
      leftOut.filter(isInBook),
      () =>
        siteText(
          "workbook.counted-one",
          "1 row counts in a general account, because its letter is missing or unknown. Correct the letter in your spreadsheet and load it again:",
        ),
      (values) =>
        siteText(
          "workbook.counted",
          "{count} rows count in a general account, because the letter is missing or unknown. Correct the letters in your spreadsheet and load it again:",
          values,
        ),
    ),
    ...rowsPart(leftOut.filter(isFinalTradingDate), () =>
      siteText(
        "workbook.final-trading-date",
        "Your spreadsheet has a final date of trading, and we do not use it. There is nothing to correct in the spreadsheet. Capital allowances are worked out in another way for the year in which a trade ends, so check any that you claim:",
      ),
    ),
  ];
}

const HIGHEST_VAT_RATE = 0.2;
const isBetween = (value, one, other) => value >= Math.min(one, other) - 0.01 && value <= Math.max(one, other) + 0.01;

// Whether the rows that are left out are the whole of the difference: the workbook's turnover is more by the sales rows, with
// or without their VAT, and its costs by no more than the purchase rows, because a purchase can be an asset.
function isExplainedBy(leftOut, differing) {
  const absent = leftOut.filter((row) => !isInBook(row));
  if (absent.length === 0 || differing.some(({ error }) => error !== undefined)) return false;
  const kindOf = ({ file, sheet }) => /^(Sales|Purchases)/.exec(file)?.[1] ?? /^(Sales|Purchases)/.exec(sheet)?.[1];
  if (absent.some((row) => row.amount === null || !kindOf(row))) return false;
  const totalOf = (kind) => absent.filter((row) => kindOf(row) === kind).reduce((total, { amount }) => total + amount, 0);
  const isMoreBy = (...names) =>
    differing.filter(({ name }) => names.includes(name)).reduce((total, { workbook, ours }) => total + workbook - ours, 0);
  const sales = totalOf("Sales");
  return (
    isBetween(isMoreBy("Turnover"), sales / (1 + HIGHEST_VAT_RATE), sales) &&
    isBetween(isMoreBy("Cost of sales", "Other direct costs", "Expenses"), 0, totalOf("Purchases"))
  );
}

// The lines of the company forms that hold a figure of the workbook's accounts, by the package's name for it. The accounts of
// a workbook count other operating income in turnover. The Company Tax Return has the lines of both regimes, and shows one.
const FORM_LINES = {
  "Turnover": [
    [["currentTurnover", "microCurrentTurnover"], "Turnover"],
    [["currentOtherOperatingIncome"], "Other operating income"],
  ],
  "Tax": [[["currentTax", "microCurrentTax"], "Tax"]],
  "Net assets": [[["currentCapitalAndReserves", "microCurrentCapitalAndReserves"], "Net assets"]],
};

// What the other forms take from a workbook.
const TAKEN_BY = {
  "vat": () => siteText("workbook.taken-vat", "The nine boxes come from the entries, not from these accounts."),
  "itsa-quarterly": () =>
    siteText(
      "workbook.taken-quarterly",
      "This form takes the income and the expenses of its period from the entries, not from these accounts.",
    ),
  "itsa-annual": () => siteText("workbook.taken-annual", "This form takes only your allowances and adjustments from the workbook."),
  "book": (hasRowsLeftOut) =>
    hasRowsLeftOut
      ? siteText("workbook.taken-book-others", "The DIYA-GL book has the other entries.")
      : siteText("workbook.taken-book", "The DIYA-GL book has the entries."),
};

const isOnPage = (regime) => !regime || !document.querySelector(`[data-regime="${regime}"][hidden]`);

/**
 * What the form's own lines hold for the figures that differ, read once the form is filled. A fill of the Company Tax Return
 * fills the lines of both regimes, so each line has its regime, and the warning names the lines of the one on the page.
 * @param {{name: string}[]} differing
 * @returns {{line: string, amount: number, regime?: string}[]} none for a form that has no such line
 */
export function formLinesOf(differing) {
  return differing.flatMap(({ name }) =>
    (FORM_LINES[name] ?? []).flatMap(([ids, line]) =>
      ids.flatMap((id) => {
        const input = document.getElementById(id);
        const amount = Number(input?.value.replaceAll(",", "") || 0);
        if (!input || (amount === 0 && line === "Other operating income")) return [];
        return [{ line, amount, regime: input.closest("[data-regime]")?.dataset.regime }];
      }),
    ),
  );
}

// A form's line is in whole pounds where the form is.
const poundsOf = (amount) => (Number.isInteger(amount) ? money(amount).slice(0, -3) : money(amount));
const LINES = {
  "Turnover": (amount) => siteText("workbook.turnover", "turnover of {amount}", { amount }),
  "Other operating income": (amount) => siteText("workbook.other-operating-income", "other operating income of {amount}", { amount }),
  "Tax": (amount) => siteText("workbook.corporation-tax", "Corporation Tax of {amount}", { amount }),
  "Net assets": (amount) => siteText("workbook.net-assets", "net assets of {amount}", { amount }),
};

function linesInWords(formLines) {
  const words = formLines.map(({ line, amount }) => LINES[line](poundsOf(amount)));
  if (words.length < 2) return words[0];
  return siteText("workbook.list", "{first} and {last}", { first: words.slice(0, -1).join(", "), last: words.at(-1) });
}

function takenFrom(formLines, form, hasRowsLeftOut) {
  const linesOnPage = formLines.filter(({ regime }) => isOnPage(regime));
  if (linesOnPage.length > 0) {
    return siteText("workbook.form-lines", "This form was filled with {lines}, from the figures that we work out.", {
      lines: linesInWords(linesOnPage),
    });
  }
  return TAKEN_BY[form]?.(hasRowsLeftOut) ?? siteText("workbook.taken", "This form was filled from the entries, not from these accounts.");
}

// The amounts that a workbook asks for and a DIYA-GL book has no place for, by the package's name for them.
const UNREAD = {
  "losses brought forward": () => siteText("workbook.unread-losses", "losses brought forward"),
  "goods and services for your own use": () => siteText("workbook.unread-own-use", "goods and services for your own use"),
  "other business income": () => siteText("workbook.unread-other-income", "other business income"),
};

function interestSentence({ amount, sheet, cell, answer }) {
  const values = { amount: money(amount), place: `${sheet}!${cell}`, answer: `${answer.sheet}!${answer.cell}` };
  return answer.type
    ? siteText(
        "workbook.interest-mark",
        "The workbook added {amount} of tax to the bank interest, in {place}. A bank pays a company its interest with no tax taken off, so type {mark} in {answer}, save the workbook and load it again.",
        { ...values, mark: answer.type },
      )
    : siteText(
        "workbook.interest-clear",
        "The workbook added {amount} of tax to the bank interest, in {place}. A bank pays a company its interest with no tax taken off, so clear {answer}, save the workbook and load it again.",
        values,
      );
}

// Why the figures differ, where the package knows it, and what to look for where it does not know it all.
function reasonsPart({ interestTax, unread = [], explainsAll = false } = {}, differing, form) {
  const known = unread.map(({ name, amount, sheet, cell }) =>
    siteText("workbook.unread", "The workbook counts {amount} of {name}, in {place}, and these figures do not have it.", {
      amount: money(amount),
      name: UNREAD[name]?.() ?? name,
      place: `${sheet}!${cell}`,
    }),
  );
  if (interestTax) known.push(interestSentence(interestTax));
  if (differing.some(({ error }) => error !== undefined)) {
    known.push(
      siteText(
        "workbook.error-advice",
        "For an error, look for words typed where an amount goes, or a row, a sheet or a file that was deleted.",
      ),
    );
  }
  if (!explainsAll && differing.some(({ error }) => error === undefined)) {
    known.push(
      form === "book"
        ? siteText(
            "workbook.check-book",
            "A formula in the workbook may be typed over. Compare these figures with your records before you use the DIYA-GL book.",
          )
        : siteText(
            "workbook.check",
            "A formula in the workbook may be typed over. Compare these figures with your records before you file.",
          ),
    );
  }
  return known.map((words) => create("p", {}, words));
}

function differingPart(differing, leftOut, formLines, form, causes) {
  if (differing.length === 0) return [];
  const isExplained = isExplainedBy(leftOut, differing);
  const absent = leftOut.filter(isRowLeftOut).length;
  const byRow =
    absent === 1
      ? siteText(
          "workbook.differs-by-row",
          "The accounts in your workbook have that row, so they differ from the figures that we work out:",
        )
      : siteText(
          "workbook.differs-by-rows",
          "The accounts in your workbook have those rows, so they differ from the figures that we work out:",
        );
  const intro = isExplained
    ? byRow
    : siteText("workbook.differs", "The accounts in your workbook are not the figures that its entries give:");
  return [
    create("p", {}, intro),
    listOf(differing.map((figure) => create("li", {}, figureSentence(figure)))),
    create("p", {}, takenFrom(formLines, form, absent > 0)),
    ...(isExplained ? [] : reasonsPart(causes, differing, form)),
  ];
}

// The workbooks of the zip that no form reads, because they are no file of the package.
function notReadPart(notRead) {
  if (notRead.length === 0) return [];
  const files = tenLines(notRead.map((path) => `“${path.split("/").at(-1)}”`)).join(", ");
  return [
    create(
      "p",
      {},
      notRead.length === 1
        ? siteText("workbook.not-read-one", "{files} was not read, because it is no file of the package.", { files })
        : siteText("workbook.not-read", "These were not read, because they are no files of the package: {files}.", { files }),
    ),
  ];
}

/**
 * Shows the warning of a workbook, or takes the one before it away when there is nothing to say.
 * @param {HTMLElement} container
 * @param {object} [read]
 * @param {object[]} [read.differing] - the figures that differ, as differingFigures of the books bundle gives them
 * @param {object[]} [read.leftOut] - the rows, as the read of the workbook gives them
 * @param {string[]} [read.notRead] - the workbooks of the zip that are no file of the package
 * @param {{line: string, amount: number, regime?: string}[]} [read.formLines] - as formLinesOf gives them
 * @param {object} [read.causes] - why the figures differ, as the read of the workbook gives them
 * @param {string} [read.form] - the kind of the card, or "book" for a DIYA-GL book saved from the workbook
 */
export function showWorkbookAgreement(container, { differing = [], leftOut = [], notRead = [], formLines = [], form, causes } = {}) {
  const parts = [...leftOutPart(leftOut, form), ...differingPart(differing, leftOut, formLines, form, causes), ...notReadPart(notRead)];
  container.replaceChildren(...parts);
  container.hidden = parts.length === 0;
}
