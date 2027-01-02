// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability MCP-05 Derive VAT figures via MCP tools
// - **Use when:** a VAT return's nine HMRC boxes must be computed from a loaded book before filing or review.
// - **Does:** deriveVatReturn in mcp/lib/vat-tools.js reads the engine's Vatinterface sheet for one obligation quarter: Vatreturns.xlsx for a Company book, Vat.xlsx for a Self Employed book; it refuses a book of any other product. It cross-checks the sheet totals against the sales and purchases journal lines and throws on disagreement. It returns every line behind boxes 1, 4, 6 and 7.
// - **Run:** no command; see Does and Entry
// - **Entry:** `mcp/lib/vat-tools.js:deriveVatReturn`; `mcp/lib/vat-tools.js:interfaceRows`
// - **Files:** mcp/lib/vat-tools.js, mcp/test/vat-tools.test.js
// - **Keywords:** derive_vat_return, vat boxes, vatinterface, hmrc vat, vat return, reconcile, mtd vat
// - **Related:** MCP-03, MCP-07
// @end-capability

// vat-tools.js -- derive_vat_return: the nine VAT boxes for one obligation
// period from the session's loaded book. The derivation is the diya-gl
// package's own; this module adds the session's "no book loaded" check and
// keeps of each journal line only what a person checks a box against.

import { deriveVatReturn as deriveVatReturnFromBook } from "@diy-accounting-uk/diya-gl";

import { businessOf } from "./book-tools.js";
import { questionFields } from "./vat-questions.js";
import { vatPaymentDatesNote, vatRatesNote } from "../../app/services/vatFlatRate.js";

// The fields of a journal line behind a box. The engine also answers the line's entry and line
// numbers, which are the book's own keys (a bank or Stripe transaction id among them), so the
// tool leaves them out: the date, reference, counterparty and amount find the line in the book.
const LINE_FIELDS = ["date", "account", "reference", "counterparty", "gross", "contributes"];

// What a line in leftOut or sideUnclear says of itself, without the entry number, as above.
const LISTED_FIELDS = ["date", "account", "counterparty", "amount", "reason"];

function listedLineForPerson(line) {
  return Object.fromEntries(LISTED_FIELDS.map((field) => [field, line[field] ?? null]));
}

function lineForPerson(line) {
  return Object.fromEntries(LINE_FIELDS.map((field) => [field, line[field] ?? null]));
}

// The library's note on the VAT Cash Accounting Scheme, which paymentDatesNote says beside the boxes.
const isPaymentDatesNote = (note) => note.includes("VAT Cash Accounting Scheme");

// The workbook of each product that holds the nine boxes, a sheet for each quarter.
const VAT_WORKBOOKS = { Company: "Vatreturns.xlsx", SelfEmployed: "Vat.xlsx" };

const OWN_BOXES =
  "To correct them, work out the nine boxes in a spreadsheet of your own, with box 1 and box 4 corrected, and load it under “Your own spreadsheet?” on the VAT form.";

function isWholeQuarter({ periodStart, periodEnd }) {
  const [[startYear, startMonth, startDay], [endYear, endMonth]] = [periodStart, periodEnd].map((day) => day.split("-").map(Number));
  return startDay === 1 && (endYear - startYear) * 12 + endMonth - startMonth === 2;
}

/**
 * What the VAT form says of a spreadsheet's sub-contractors' bills with no VAT, which can be reverse charges: the VAT that
 * box 1 and box 4 can each lack, or hold too much of, and how to correct them.
 * @param {{reverseChargeUnsaid: {entryNumbers: string[], vat: number}, periodStart: string, periodEnd: string}} derived
 * @param {string} product - the book's DIYA-GL product name
 */
export function reverseChargeNote({ reverseChargeUnsaid: { entryNumbers, vat }, ...period }, product) {
  const count = entryNumbers.length;
  const amount = Math.abs(vat).toLocaleString("en-GB", { style: "currency", currency: "GBP" });
  const workbook = isWholeQuarter(period) && VAT_WORKBOOKS[product];
  if (vat < 0) {
    const tooHigh =
      count === 1
        ? `1 sub-contractor's credit note has no VAT, and a spreadsheet has no place to say that the reverse charge applies. If the credit note says that it does, box 1 and box 4 are each too high by up to ${amount}, and box 5 is right.`
        : `${count} sub-contractors' bills or credit notes have no VAT, and a spreadsheet has no place to say that the reverse charge applies. If they say that it does, box 1 and box 4 are each too high by up to ${amount}, and box 5 is right.`;
    const takeOff = `To correct them, open ${workbook} and take that VAT off G9 and off G15 on the sheet of your quarter, from VATQtr1 to VATQtr5. Save it and load it under “Your own spreadsheet?” on the VAT form. Choose that sheet, and G9 as the cell that holds box 1.`;
    return [tooHigh, workbook ? takeOff : OWN_BOXES].join(" ");
  }
  const tooLow =
    count === 1
      ? `1 sub-contractor's bill has no VAT, and a spreadsheet has no place to say that the reverse charge applies. If the bill says that it does, box 1 and box 4 are each too low by up to ${amount}, and box 5 is right.`
      : `${count} sub-contractors' bills or credit notes have no VAT, and a spreadsheet has no place to say that the reverse charge applies. If they say that it does, box 1 and box 4 are each too low by up to ${amount}, and box 5 is right.`;
  const add = `To correct them, open ${workbook} and add that VAT to G9 and to G15 on the sheet of your quarter, from VATQtr1 to VATQtr5. Save it and load it under “Your own spreadsheet?” on the VAT form. Choose that sheet, and G9 as the cell that holds box 1.`;
  return [tooLow, workbook ? add : OWN_BOXES].join(" ");
}

// The library ends its own text on the same bills with a tax code that nobody can give, and names them by entry number.
function withoutLibraryNote(text, entryNumbers) {
  const named = text.indexOf(`(${entryNumbers.join(", ")})`);
  return named < 0 ? text : text.slice(0, text.lastIndexOf(". ", named) + 1);
}

/**
 * The VAT return of the session's loaded book, with the business it belongs to: a person can have the books of several
 * businesses open in several chats. It covers the quarter ending on periodEnd, or the days from periodStart to it.
 * @param {Object} session
 * @param {{periodEnd: string, periodStart?: string, periodKey?: string}} params
 */
export async function vatReturnOfSession(session, params = {}) {
  if (!session.book || !session.lines) {
    throw new Error("No book is loaded. Call open_book first.");
  }
  // The workbook's due date is a month after the period ends, not HMRC's deadline, so the answer leaves it out.
  const derived = await deriveVatReturnFromBook(session.book, session.lines, params);
  delete derived.dueDate;
  const { reverseChargeUnsaid } = derived;
  // Both name purchases by entry number, for a program that adds books up. reverseChargeNote says the same in words.
  delete derived.workbookParts;
  delete derived.reverseChargeUnsaid;
  const lines = Object.fromEntries(Object.entries(derived.lines).map(([box, boxLines]) => [box, boxLines.map(lineForPerson)]));
  const leftOut = derived.leftOut.map(listedLineForPerson);
  const sideUnclear = derived.sideUnclear.map(listedLineForPerson);
  const notes = derived.notes.filter((note) => !isPaymentDatesNote(note));
  const ofReverseCharge = reverseChargeUnsaid && {
    reverseChargeNote: reverseChargeNote({ ...derived, reverseChargeUnsaid }, session.book.entityInformation?.["diya-gl:product"]),
    workbookDifference: withoutLibraryNote(derived.workbookDifference ?? "", reverseChargeUnsaid.entryNumbers) || null,
  };
  return {
    entity: businessOf(session.book),
    ...questionFields(derived),
    ...derived,
    lines,
    leftOut,
    sideUnclear,
    ratesNote: vatRatesNote(derived.scheme),
    paymentDatesNote: vatPaymentDatesNote(),
    notes: reverseChargeUnsaid ? notes.map((note) => withoutLibraryNote(note, reverseChargeUnsaid.entryNumbers)).filter(Boolean) : notes,
    ...ofReverseCharge,
  };
}

/** derive_vat_return: vatReturnOfSession without the exact pounds, which are for adding returns and are not the boxes. */
export async function deriveVatReturn(session, params) {
  const answer = { ...(await vatReturnOfSession(session, params)) };
  delete answer.hmrcExact;
  return answer;
}
