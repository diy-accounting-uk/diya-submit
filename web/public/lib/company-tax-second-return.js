// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/company-tax-second-return.js
// One return of a long period of account, sent alone after HMRC accepted the other: return 2 in most filings, and return 1
// when return 2 went first with a loss that return 1 holds. The receipt of the accepted return holds the answers that both
// were made from, so the form opens with them, and Submit's own lists say whether HMRC has the other already. The server
// takes the two under one filing id.

import { boxRow } from "./ct600-boxes.js";
import { FIRST_PERIOD_START_FIELD } from "./ct600-fields.js";
import { longDateText } from "./long-period.js";
import { RECEIPT_ROUTE, listedReturns, readJson, standingOfReturn } from "./second-return-standing.js";

// The person who makes the declaration signs each return, so the second to go can name another one.
const DECLARATION_BOXES = new Set(["975", "985"]);
const SHOWN_BOXES = [315, 440, 528];

// HMRC holds one of the two returns, so the accounts and the 15-month figures, which both rest on, no longer change here.
export const LOCKED_LONG_FIELDS = [
  "periodStart",
  "periodEnd",
  FIRST_PERIOD_START_FIELD,
  "nonTradingLoanRelationshipCredits",
  "depreciation",
  "amortisation",
  "entertaining",
  "lossOnAssetsSold",
  "donations",
  "lossOutsideUk",
  "lossesBroughtForward",
  "priorPeriodStart",
  "priorPeriodTradeCarriedOn",
  "priorPeriodTradeInUk",
  "priorPeriodProfitsBeforeDonations",
  "priorPeriodDonations",
  "priorPeriodAssociatedCompanies",
  "priorPeriodFrankedInvestmentIncome",
  "tradeName",
  "sendTo",
];

const siteText = (...parameters) => window.siteText(...parameters);

const refusal = (cause, label, href) => ({ refusal: { cause, next: href ? { label, href } : null } });

const receiptsLink = () => [siteText("ch.ct.your-receipts", "Your receipts"), "../hmrc/receipt/receipts.html"];

const loadFailed = (other) =>
  refusal(
    siteText("ch.ct.second-load-failed", "We could not load return {other} of this filing. Open it again from your receipts.", { other }),
    ...receiptsLink(),
  );

// Why the return cannot go from here, or null when it can.
function alreadySentRefusal(part, { state, entry }, clientId) {
  if (state === "accepted") {
    return refusal(
      siteText("ch.ct.second-accepted", "HMRC has accepted both returns of this filing, so there is nothing more to send."),
      siteText("ch.ct.second-open-accepted", "Open return {part} of 2", { part }),
      `filings.html?receipt=${encodeURIComponent(entry.name)}`,
    );
  }
  if (state === "waiting") {
    return refusal(
      siteText(
        "ch.ct.second-waiting",
        "HMRC has return {part} of 2, with correlation ID {id}, and has not given its final answer. Do not send it again. We email you when HMRC answers.",
        { part, id: entry.correlationId },
      ),
      siteText("ch.ct.second-see-status", "See where return {part} of 2 stands", { part }),
      `filings.html?${new URLSearchParams({ filing: entry.correlationId, kind: "ct600", ...(clientId ? { clientId } : {}) })}`,
    );
  }
  return null;
}

const notOfPairText = (part) =>
  part === 2
    ? siteText("ch.ct.second-not-long", "That receipt is not return 1 of a period of account over 12 months, so no return 2 follows it.")
    : siteText("ch.ct.first-not-long", "That receipt is not return 2 of a period of account over 12 months, so no return 1 goes with it.");

/** The loss that return 2 carries back into return 1, from the answers that a return was made from. */
const lossCarriedBackIn = (values) => Number(values.lossCarriedBackAp2 ?? 0);

/**
 * The state the form opens in to send one return alone, or the refusal that says why it cannot.
 * @param {1|2} part - the return to send
 * @param {string} receiptName - a receipt of the other return
 * @param {string|null} clientId - the practice's client the filing is for
 * @returns {Promise<{refusal: {cause: string, next: object|null}}|{receipt: object, longPeriod: object, sentAlone: object}>}
 */
export async function readLoneReturn(part, receiptName, clientId) {
  const accepted = 3 - part;
  const listed = await listedReturns(clientId);
  const opened = listed?.receipts?.find(({ name }) => name === receiptName);
  if (!opened) return loadFailed(accepted);
  if (opened.longPeriod?.part !== accepted) return refusal(notOfPairText(part), ...receiptsLink());
  const { filingId } = opened.longPeriod;
  const standing = standingOfReturn(part, filingId, listed);
  const alreadySent = alreadySentRefusal(part, standing, clientId);
  if (alreadySent) return alreadySent;
  const { other, state, entry } = standing;
  const receipt = await readJson(`${RECEIPT_ROUTE}/${encodeURIComponent(other.name)}`);
  if (!receipt?.formRequest?.company || !receipt.formRequest.values || !receipt.filed?.boxes) return loadFailed(accepted);
  const { correlationId, irmark } = receipt;
  const settled = { "no-answer": "NO_ANSWER", "refused": "REJECT" }[state];
  const lossCarriedBack = lossCarriedBackIn(receipt.formRequest.values);
  const parts = [null, null];
  parts[accepted - 1] = { correlationId, statusCode: "ACCEPT", irmark, receiptId: other.name.replace(/\.json$/, ""), lossCarriedBack };
  if (settled) parts[part - 1] = { correlationId: entry.correlationId, statusCode: settled };
  return {
    receipt,
    longPeriod: { filingId, parts },
    sentAlone: {
      part,
      receiptName: other.name,
      clientId: clientId ?? null,
      acceptedOn: other.timestamp.slice(0, 10),
      correlationId,
      boxes: Object.fromEntries([30, 35, ...SHOWN_BOXES].map((box) => [box, receipt.filed.boxes[box]])),
      lossCarriedBack,
      state,
      earlierCorrelationId: entry?.correlationId ?? null,
    },
  };
}

function stateText({ part, state, earlierCorrelationId }) {
  if (state === "refused")
    return siteText("ch.ct.second-refused", "HMRC refused return {part} of 2. Correct it below, and send it alone.", { part });
  if (state === "no-answer") {
    return siteText(
      "ch.ct.second-no-answer",
      "HMRC gave no final answer to return {part} of 2. Send it again only when HMRC's Online Services Helpdesk says that it does not have the return with correlation ID {id}.",
      { part, id: earlierCorrelationId },
    );
  }
  return siteText(
    "ch.ct.second-not-sent",
    "Submit holds no answer from HMRC to return {part} of 2. If you sent it, and Submit said that it could not confirm whether HMRC received it, contact support before you send it.",
    { part },
  );
}

const amendHref = ({ receiptName }) => `fileCompanyTaxReturn.html?amend=${encodeURIComponent(receiptName)}`;

const pounds = (value) => `£${Number(value).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const wholePounds = (value) => Number(value).toLocaleString("en-GB");

const closedText = ({ part }) =>
  part === 2
    ? siteText(
        "ch.ct.second-closed",
        "You send return 2 alone. The accounts and the answers of return 1 are closed, because HMRC holds return 1 as it was made from them. To change one of them, amend return 1 first, then send return 2.",
      )
    : siteText(
        "ch.ct.first-closed",
        "You send return 1 alone, with the loss that return 2 carries back in its box 275. The accounts and the answers of return 2 are closed, because HMRC holds return 2 as it was made from them. To change one of them, send return 1 first, then amend return 2.",
      );

/** What HMRC accepted for one return, how the other stands and why the answers of the accepted one are closed. */
export function acceptedReturnPanel(sentAlone, { create }) {
  const { part, boxes, acceptedOn, correlationId, receiptName, lossCarriedBack } = sentAlone;
  const other = 3 - part;
  const row = (term, value) => create("div", { class: "filing-status-row" }, create("dt", {}, term), create("dd", {}, value));
  return create(
    "section",
    { "id": "acceptedReturnPanel", "class": "form-section", "aria-labelledby": "acceptedReturnPanelHeading" },
    create("h3", { id: "acceptedReturnPanelHeading" }, siteText("ch.ct.second-heading", "HMRC accepted return {other} of 2", { other })),
    create(
      "dl",
      { class: "filing-status-list" },
      row(
        siteText("ch.filing.ct-status-period", "Period"),
        siteText("ch.ct.range", "{start} to {end}", { start: longDateText(boxes[30]), end: longDateText(boxes[35]) }),
      ),
      row(siteText("ch.ct.second-accepted-on", "Accepted"), longDateText(acceptedOn)),
      ...SHOWN_BOXES.filter((box) => boxes[box] !== undefined).map((box) => row(boxRow(box).label, pounds(boxes[box]))),
      ...(part === 1 ? [row(siteText("ch.ct.loss-into-first", "Loss carried back into return 1"), pounds(lossCarriedBack))] : []),
      row(siteText("ch.filing.ct-status-correlation-id", "Correlation ID"), correlationId),
    ),
    create(
      "p",
      {},
      create(
        "a",
        { href: `filings.html?receipt=${encodeURIComponent(receiptName)}`, id: "acceptedReturnCopyLink" },
        siteText("ch.ct.second-copy", "See your copy of return {other}", { other }),
      ),
    ),
    create("p", { id: "returnLeftState", class: "status-message status-warning" }, stateText(sentAlone)),
    create(
      "p",
      { id: "acceptedReturnClosed" },
      closedText(sentAlone),
      ...(part === 2
        ? [" ", create("a", { href: amendHref(sentAlone), id: "amendFirstReturnLink" }, siteText("ch.ct.second-amend", "Amend return 1"))]
        : []),
    ),
  );
}

const changedBoxes = (filed, current) =>
  [...new Set([...Object.keys(filed), ...Object.keys(current)])].filter(
    (box) => !DECLARATION_BOXES.has(box) && String(filed[box]) !== String(current[box]),
  );

/**
 * Why return 2 cannot go with these answers: they give return 1 figures that HMRC does not hold, as a loss of the second
 * period set against the first does. Null when return 1 stays as HMRC accepted it.
 * @param {object} sentAlone
 * @param {object} filed - the boxes HMRC accepted for return 1
 * @param {object} current - the boxes these answers give return 1
 * @returns {{title: string, cause: string, next: {label: string, href: string}}|null}
 */
function changedFirstReturn(sentAlone, filed, current) {
  const boxes = changedBoxes(filed, current);
  if (boxes.length === 0) return null;
  return {
    title: siteText("ch.ct.second-changes-first-title", "These answers change return 1"),
    cause: siteText(
      "ch.ct.second-changes-first",
      "These answers change return 1, which HMRC accepted on {date} (box {boxes}). Return 2 goes only with return 1 as HMRC holds it, so nothing has been sent. Take the change out, or amend return 1 first and then send return 2.",
      { date: longDateText(sentAlone.acceptedOn), boxes: boxes.join(", ") },
    ),
    next: { label: siteText("ch.ct.second-amend", "Amend return 1"), href: amendHref(sentAlone) },
  };
}

/**
 * Why return 1 cannot go with these answers once HMRC has return 2: they change the loss that return 2 carries back into it,
 * or a box of return 2. Null when return 2 stays as HMRC accepted it.
 * @param {{filed: object, lossCarriedBack: number, receiptId: string}} held - the boxes and the loss that HMRC accepted for
 *   return 2, and its receipt
 * @param {{boxes: object, carryBack?: {amount: number}}} current - return 2 as these answers give it
 * @returns {{title: string, cause: string, next: {label: string, href: string}}|null}
 */
function changedSecondReturn({ filed, lossCarriedBack, receiptId }, { boxes, carryBack }) {
  const title = siteText("ch.ct.first-changes-second-title", "These answers change return 2");
  const next = {
    label: siteText("ch.ct.second-copy", "See your copy of return {other}", { other: 2 }),
    href: `filings.html?receipt=${encodeURIComponent(receiptId + ".json")}`,
  };
  const now = carryBack?.amount ?? 0;
  if (now !== lossCarriedBack) {
    return {
      title,
      cause: siteText(
        "ch.ct.first-changes-loss",
        "HMRC accepted return 2 with £{held} of its loss carried back into return 1, and with these answers return 1 takes £{now}. Nothing has been sent. Take the change out and send return 1, then amend return 1 from its receipt.",
        { held: wholePounds(lossCarriedBack), now: wholePounds(now) },
      ),
      next,
    };
  }
  const changed = changedBoxes(filed, boxes);
  if (changed.length === 0) return null;
  return {
    title,
    cause: siteText(
      "ch.ct.first-changes-second",
      "These answers change return 2, which HMRC accepted (box {boxes}). Nothing has been sent. Take the change out and send return 1, then amend the returns from their receipts.",
      { boxes: changed.join(", ") },
    ),
    next,
  };
}

/**
 * Why the return that is left cannot go with these answers. Return 1 goes only with the loss that HMRC holds in return 2, and
 * return 2 sent alone only with return 1 as HMRC holds it.
 * @param {{longPeriod: {parts: Array<object|null>}|null, amendment: object|null, sentAlone: object|null}} sending
 * @param {[object|null, object|null]} filedBoxes - the boxes that HMRC accepted for each return
 * @param {object[]} returns - the two returns as these answers give them
 * @returns {{title: string, cause: string, next: {label: string, href: string}}|null}
 */
export function changeOfAcceptedReturn({ longPeriod, amendment, sentAlone }, filedBoxes, returns) {
  const [first, second] = longPeriod?.parts ?? [];
  const isSecondHeld = second?.statusCode === "ACCEPT" && first?.statusCode !== "ACCEPT" && !amendment;
  if (isSecondHeld) return changedSecondReturn({ ...second, filed: filedBoxes[1] }, returns[1]);
  return sentAlone ? changedFirstReturn(sentAlone, filedBoxes[0], returns[0].boxes) : null;
}

/** Shows a refusal with its next step, in the page's message. */
export function showLoneReturnFailure(failure, title) {
  window.showFailure(Object.assign(new Error(failure.cause), { failure }), title);
}
