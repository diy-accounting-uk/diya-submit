// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/company-tax-review.js
// The review of the Company Tax Return that a person is about to file: the answers they gave, the CT600 boxes, the
// computation and the losses, each with a link that opens the question behind it. A period of account over 12 months shows
// a review of each of its two returns.

import { regimeOf } from "./company-accounts-fields.js";
import { computationLineLabel } from "./company-tax-loss-fields.js";
import { COMPUTATION_LINES, boxChangeTarget, lineChangeTarget, longPeriodOf, priorTradingIsEmpty, reviewAnswers } from "./ct600-fields.js";
import { ct600RecordHtml } from "./filing-record.js";
import { isIsoDate, longDateText, returnDueDate, taxDueDate } from "./long-period.js";
import { changeLink } from "./review-change.js";

// page-chrome.js gives the text in the reader's language; without it the English stands.
const siteText = (id, english, values) =>
  globalThis.siteText
    ? globalThis.siteText(id, english, values)
    : english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));

// A few answers of £0 stand with the rest. More than that hide the answers that were given, so they fold under their number.
const MOST_NIL_ANSWERS = 2;

const ABSENT_FIGURE = "—";
const NOT_GIVEN_TEXT = siteText("ch.ct600.not-given", "Not given");

const ACCOUNTS_NOTES_TITLE = siteText("ch.ct.accounts-notes", "Notes to the accounts");

const LEDGER_TITLES = {
  profitAndLoss: siteText("ch.ct.profit-and-loss", "Profit and loss account"),
  balanceSheet: siteText("ch.ct.balance-sheet", "Balance sheet"),
};

// The computation lines only a long period of account has.
const LONG_ONLY_LINES = new Set(["adjustedProfitBeforeAccountingPeriodAdjustments", "timeApportionment"]);

function tableRow(...cells) {
  const row = document.createElement("tr");
  for (const cell of cells) {
    const td = document.createElement("td");
    if (cell instanceof Node) {
      td.append(cell);
    } else {
      td.textContent = String(cell);
    }
    row.append(td);
  }
  return row;
}

function amountCell(cell, text, style) {
  cell.textContent = text;
  cell.classList.add("amount");
  if (style) cell.classList.add(`amount--${style}`);
}

/**
 * The review of one Company Tax Return page.
 * @param {object} page - the page's own state and helpers
 * @param {(id: string) => HTMLElement} page.element
 * @param {Function} page.create
 * @param {(value: number, deduction?: boolean) => string} page.formatPounds
 * @param {{key: string, title: string}[]} page.yearColumns - the columns of the accounts, this year and last year
 * @param {(values: object) => string} page.sendToOf - where the accounts go
 * @param {() => boolean} page.isSendToAsked - whether the form asks where the accounts go
 * @param {(values: object) => string} page.copyOf - which copy of the accounts Companies House gets
 * @param {(derived: object, idPrefix: string, idSuffix?: string) => HTMLElement[]} page.workedLossRows
 * @param {(boxes: object, taxDue: string, returnDue: string) => string} page.dueText
 * @param {(period: {periodStart: string, periodEnd: string}) => string} page.periodRangeText
 * @param {() => ({companyName: string, companyNumber: string}|null)} page.companyOnReview
 * @returns {{renderReview: (preview: object, values: Record<string, string|boolean>) => void}}
 */
export function companyTaxReview({
  element,
  create,
  formatPounds,
  yearColumns,
  sendToOf,
  isSendToAsked,
  copyOf,
  workedLossRows,
  dueText,
  periodRangeText,
  companyOnReview,
}) {
  function companyChangeLink() {
    return changeLink("company", siteText("ch.ct.change-company", " company").trim());
  }

  function answersTables(rows, caption = null) {
    const isNil = ({ value }) => value === NOT_GIVEN_TEXT || value === "£0";
    const nil = rows.filter(isNil);
    if (nil.length <= MOST_NIL_ANSWERS) return [answersTable(rows, caption)];
    const given = rows.filter((row) => !isNil(row));
    const title = siteText("ch.ct.review-nil-answers", "{count} answers of £0 or not given", { count: nil.length });
    return [
      ...(given.length > 0 ? [answersTable(given, caption)] : []),
      create("details", { class: "form-fold" }, create("summary", {}, title), answersTable(nil)),
    ];
  }

  // The answers under the accounts' statements are the notes to those accounts, so they carry a caption as the statements do.
  function answersTable(rows, caption = null) {
    const body = rows.map((row) => {
      const tr = tableRow(row.reference ?? "", row.label, row.value, changeLink(row.id, row.label));
      tr.children[0].classList.add("review-table__box-cell");
      tr.id = `review-row-${row.id}`;
      tr.tabIndex = -1;
      return tr;
    });
    return create(
      "table",
      { class: `results-table review-table review-table--boxes review-table--answers${caption ? " review-table--notes" : ""}` },
      ...(caption ? [create("caption", {}, caption)] : []),
      create("colgroup", {}, ...["box", "question", "answer", "change"].map((name) => create("col", { class: `review-table__${name}` }))),
      create(
        "thead",
        {},
        create(
          "tr",
          {},
          ...[
            siteText("ch.ct.column-box", "Box"),
            siteText("ch.ct.column-question", "Question"),
            siteText("ch.ct.column-answer", "Answer"),
            siteText("ch.ct.change", "Change"),
          ].map((text) => create("th", { scope: "col" }, text)),
        ),
      ),
      create("tbody", {}, ...body),
    );
  }

  // One statement of the accounts as the form lays it out: a row per line, a column per year, each
  // figure with its own Change link. A line with no figure shows "—"; a year with no figures has no column.
  function ledgerReviewTable(table, rows) {
    const years = yearColumns.filter(({ key }) => rows.some((row) => row.ledger.year === key));
    const lines = [...new Map(rows.map((row) => [row.ledger.line, row.ledger.lineLabel])).entries()];
    const body = lines.map(([line, lineLabel]) =>
      create(
        "tr",
        {},
        create("th", { scope: "row" }, lineLabel),
        ...years.map(({ key, title }) => {
          const row = rows.find((candidate) => candidate.ledger.line === line && candidate.ledger.year === key);
          if (!row) return create("td", { "class": "amount review-table__figure", "data-column": title }, ABSENT_FIGURE);
          const typed = row.value !== NOT_GIVEN_TEXT;
          const cell = create(
            "td",
            { "id": `review-row-${row.id}`, "tabindex": "-1", "class": "amount review-table__figure", "data-column": title },
            create("span", {}, typed ? row.value : ABSENT_FIGURE),
            " ",
            changeLink(row.id, row.label),
          );
          return cell;
        }),
      ),
    );
    return create(
      "table",
      { "class": "results-table review-table review-table--ledger", "data-ledger": table },
      create("caption", {}, LEDGER_TITLES[table]),
      create(
        "thead",
        {},
        create(
          "tr",
          {},
          create("th", { scope: "col" }, siteText("ch.ct.column-line", "Line")),
          ...years.map(({ title }) => create("th", { scope: "col", class: "amount" }, title)),
        ),
      ),
      create("tbody", {}, ...body),
    );
  }

  function answersAfter(ledgers, answers) {
    return ledgers.size > 0 ? answersTables(answers, ACCOUNTS_NOTES_TITLE) : answersTables(answers);
  }

  // A review section: its answers with their box, and the accounts' figures as their statements.
  function reviewTable(id, title, rows) {
    const parts = [];
    let answers = [];
    const ledgers = new Map();
    for (const row of rows) {
      if (!row.ledger) {
        answers.push(row);
        continue;
      }
      if (answers.length > 0) parts.push(...answersAfter(ledgers, answers));
      answers = [];
      if (!ledgers.has(row.ledger.table)) {
        ledgers.set(row.ledger.table, []);
        parts.push(row.ledger.table);
      }
      ledgers.get(row.ledger.table).push(row);
    }
    if (answers.length > 0) parts.push(...answersAfter(ledgers, answers));
    return create(
      "section",
      { id: `review-${id}` },
      create("h4", {}, title),
      ...parts.map((part) => (typeof part === "string" ? ledgerReviewTable(part, ledgers.get(part)) : part)),
    );
  }

  function renderAnswers(values) {
    element("reviewAnswers").replaceChildren(...reviewAnswers(values).map(({ id, title, rows }) => reviewTable(id, title, rows)));
  }

  function companiesHouseCopyText(values) {
    if (regimeOf(values) === "micro")
      return siteText("ch.ct.ch-gets-micro", "The micro-entity balance sheet and notes. The profit and loss account goes to HMRC only.");
    if (copyOf(values) === "filleted") {
      return siteText(
        "ch.ct.ch-gets-filleted",
        "Filleted accounts. The profit and loss account and the directors' report are left out of the copy on the public register.",
      );
    }
    return siteText(
      "ch.ct.ch-gets-full",
      "The full accounts, including the profit and loss account and the directors' report. Companies House publishes them.",
    );
  }

  function renderSendTo(values) {
    if (!isSendToAsked()) {
      element("reviewSendTo").replaceChildren();
      return;
    }
    const both = sendToOf(values) === "both";
    const rows = [
      {
        id: "sendTo",
        label: siteText("ch.ct.sending-to", "Sending the accounts to"),
        value: both
          ? siteText("ch.ct.sending-both", "Companies House first, then HMRC with the Company Tax Return")
          : siteText("ch.ct.sending-hmrc", "HMRC with the Company Tax Return"),
      },
    ];
    if (both) {
      rows.push(
        {
          id: regimeOf(values) === "small" ? "companiesHouseCopy" : "sendTo",
          label: siteText("ch.ct.ch-receives", "What Companies House receives"),
          value: companiesHouseCopyText(values),
        },
        {
          id: "sendTo",
          label: siteText("ch.ct.hmrc-receives", "What HMRC receives"),
          value: siteText("ch.ct.hmrc-receives-value", "The full accounts, with the Company Tax Return"),
        },
      );
    }
    const table = reviewTable("sendTo", siteText("ch.ct.where-accounts-go", "Where the accounts go"), rows);
    // The review rows share one id scheme, so a second row for the same answer carries a distinct id.
    const [, , hmrcRow] = table.querySelectorAll("tbody tr");
    if (hmrcRow) hmrcRow.id = "review-row-hmrcAccounts";
    element("reviewSendTo").replaceChildren(table);
  }

  // The nodes of record markup that filing-record.js built, escaping every value it holds.
  function recordNodes(html) {
    return [...new DOMParser().parseFromString(html, "text/html").body.childNodes];
  }

  // The CT600 boxes as the filed copy shows them, each row with a Change link to the question that gives it.
  function ct600ReviewRecord(boxes, values, part, idSuffix, tableId) {
    return ct600RecordHtml({
      boxes,
      utr: values.utr,
      companyName: boxes[1] ?? companyOnReview()?.companyName,
      companyNumber: boxes[2] ?? companyOnReview()?.companyNumber,
      title: siteText("ch.ct.review-record-title", "Company Tax Return (CT600)"),
      subtitle: siteText("ch.ct.record-period", "Period covered by the return {start} to {end}", {
        start: boxes[30] ? longDateText(boxes[30]) : "",
        end: boxes[35] ? longDateText(boxes[35]) : "",
      }),
      tableId,
      rowId: (box) => `review-box-${box}${idSuffix}`,
      changeCellHtml: (box, label) => {
        const target = boxChangeTarget(String(box), values, part);
        const link = target ? changeLink(target, siteText("ch.ct.change-box", "box {box}, {label}", { box, label })) : companyChangeLink();
        return `<td class="change">${link.outerHTML}</td>`;
      },
    });
  }

  // The losses of a return under its computation, as the worked tax panel shows them.
  function lossesReview(derived, idSuffix = "") {
    const rows = workedLossRows(derived, "review", idSuffix);
    const isTaxOfClaim = ({ id }) => id === `reviewCarryBack${idSuffix}`;
    const part = (title, partRows) =>
      partRows.length > 0 ? [create("h4", {}, title), create("dl", { class: "worked-tax__list" }, ...partRows)] : [];
    return create(
      "section",
      { id: `reviewLosses${idSuffix}`, class: "review-losses", ...(rows.length > 0 ? {} : { hidden: "" }) },
      ...part(
        siteText("ch.ct.fold-trading-losses", "Trading losses"),
        rows.filter((row) => !isTaxOfClaim(row)),
      ),
      ...part(siteText("ch.ct.carry-back-claim", "Carry-back claim"), rows.filter(isTaxOfClaim)),
    );
  }

  function computationTableRows(derived, values, part, idSuffix, lineLabels = {}) {
    const lines = derived.computationLines;
    return COMPUTATION_LINES.filter(({ field }) => lines[field] !== undefined || !LONG_ONLY_LINES.has(field)).map(
      ({ field, meaning, deduction, style }) => {
        const label = lineLabels[field] ?? computationLineLabel({ field, meaning }, derived);
        const row = tableRow(label, "", changeLink(lineChangeTarget(field, values, part), label));
        amountCell(row.children[1], formatPounds(lines[field], deduction), style);
        row.id = `review-line-${field}${idSuffix}`;
        return row;
      },
    );
  }

  function renderEmptyPriorTrading(values) {
    const warning = element("emptyPriorTrading");
    warning.hidden = !priorTradingIsEmpty(values);
    warning.textContent = warning.hidden
      ? ""
      : siteText(
          "ch.small.prior-profit-and-loss-empty",
          "These accounts state last year's turnover, costs and profit as 0. If the company traded last year, go back to the form and type them from last year's accounts before you file.",
        );
  }

  function renderReview(preview, values) {
    renderSendTo(values);
    renderAnswers(values);
    renderEmptyPriorTrading(values);
    const long = Array.isArray(preview.returns);
    element("singleReview").hidden = long;
    element("longReviews").hidden = !long;
    element("longReviews").replaceChildren();
    const due = element("singleReviewDue");
    due.hidden = long || !isIsoDate(values.periodEnd);
    due.textContent = due.hidden ? "" : dueText(preview.boxes, taxDueDate(values.periodEnd), returnDueDate(values.periodEnd));
    if (long) {
      renderLongReviews(preview, values);
      element("previewIxbrl").textContent = preview.returns.map((part) => part.computationsIxbrl).join("\n");
      return;
    }
    element("ct600Record").replaceChildren(...recordNodes(ct600ReviewRecord(preview.boxes, values, 1, "", "ct600Table")));
    element("computationsTable")
      .querySelector("tbody")
      .replaceChildren(...computationTableRows(preview, values, 1, ""));
    element("reviewLosses")?.remove();
    element("computationsTable").after(lossesReview(preview));
    element("previewIxbrl").textContent = preview.computationsIxbrl;
  }

  function reviewTables(index) {
    const boxes = create("div", { class: "customer-copy-sheet" }, create("div", { class: "submission-record" }));
    const computations = create(
      "table",
      { id: `computationsTable${index}`, class: "results-table review-table" },
      create(
        "colgroup",
        {},
        create("col"),
        create("col", { class: "review-table__value" }),
        create("col", { class: "review-table__change" }),
      ),
      create(
        "thead",
        {},
        create(
          "tr",
          {},
          create("th", { scope: "col" }, siteText("ch.ct.column-line", "Line")),
          create("th", { scope: "col", class: "amount" }, "£"),
          create("th", { scope: "col" }, siteText("ch.ct.change", "Change")),
        ),
      ),
      create("tbody"),
    );
    return { boxes, computations };
  }

  function renderLongReviews(preview, values) {
    const periodDays = longPeriodOf(values).days;
    const sections = preview.returns.map((part, position) => {
      const suffix = position === 0 ? "" : "Ap2";
      const days = longPeriodOf(values).periods[position].days;
      const { boxes, computations } = reviewTables(part.part);
      boxes.firstChild.replaceChildren(...recordNodes(ct600ReviewRecord(part.boxes, values, part.part, suffix, `ct600Table${part.part}`)));
      // The record stands under the h4 of its return here, and is headed h2 where it is a page of its own.
      boxes.querySelector("h2").setAttribute("aria-level", "5");
      computations.querySelector("tbody").replaceChildren(
        ...computationTableRows(part, values, part.part, suffix, {
          adjustedProfitBeforeAccountingPeriodAdjustments:
            part.computationLines.adjustedProfitBeforeAccountingPeriodAdjustments < 0
              ? siteText("ch.ct.line-long-adjusted-loss", "Adjusted loss for the {days} days of the period of account", {
                  days: periodDays,
                })
              : siteText("ch.ct.line-long-adjusted", "Adjusted profit for the {days} days of the period of account", { days: periodDays }),
          timeApportionment: siteText("ch.ct.line-long-apportionment", "Time apportionment: {days} of {whole} days", {
            days,
            whole: periodDays,
          }),
        }),
      );
      return create(
        "section",
        { "id": `review-return-${part.part}`, "class": "return-review", "aria-labelledby": `reviewReturn${part.part}Heading` },
        create(
          "h3",
          { id: `reviewReturn${part.part}Heading` },
          siteText("ch.ct.return-of-2-range", "Return {part} of 2: {range}", { part: part.part, range: periodRangeText(part) }),
        ),
        create("p", { class: "review-due" }, dueText(part.boxes, part.taxDueDate, part.returnDueDate)),
        create("h4", {}, siteText("ch.ct.boxes-return", "CT600 boxes, return {part}", { part: part.part })),
        boxes,
        create("h4", {}, siteText("ch.ct.computations-return", "Computations, return {part}", { part: part.part })),
        computations,
        lossesReview({ ...part, periodOfAccount: preview.periodOfAccount }, suffix),
      );
    });
    element("longReviews").replaceChildren(...sections);
  }

  return { renderReview };
}
