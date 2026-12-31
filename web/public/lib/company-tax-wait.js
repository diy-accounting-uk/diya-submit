// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/company-tax-wait.js
// What the Company Tax Return page says while HMRC checks a return, and when HMRC gave no answer in the time that
// Submit asks for one.

// page-chrome.js gives the text in the reader's language; without it the English stands.
const siteText = (id, english, values) =>
  globalThis.siteText
    ? globalThis.siteText(id, english, values)
    : english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));

// HMRC refused the return, or gave no answer to it in the time that Submit asks for one.
export const canSendAgain = ({ statusCode }) => statusCode === "REJECT" || statusCode === "NO_ANSWER";

// No more word comes on the return, so nothing asks again.
export const isSettled = (outcome) => outcome.statusCode === "ACCEPT" || canSendAgain(outcome);

// HMRC's status of a return, in the word a sentence about the return reads it as. A return HMRC has
// not settled reads as waiting, as the polls treat it, until HMRC answers ACCEPT or REJECT.
export function returnStatusWord(statusCode) {
  if (statusCode === "ACCEPT") return siteText("ch.ct.status-accept", "accepted");
  if (statusCode === "REJECT") return siteText("ch.ct.status-reject", "rejected");
  return siteText("ch.ct.status-pending", "waiting to be checked");
}

const nextWaitsText = (part, nextPart) =>
  siteText("ch.ct.wait-two-stopped", "Return {next} of 2 has not been sent. You send it after HMRC accepts return {part} of 2.", {
    part,
    next: nextPart,
  });

/**
 * What the reader does while HMRC checks a return: nothing. The words stand apart from the line that each check writes
 * again, so a screen reader hears them once. part is which of two returns waits, and nextPart the one that is not sent yet.
 * @returns {HTMLElement[]}
 */
export function returnWaitText({ correlationId, stopped, part, nextPart, clientId, create, paragraph }) {
  const first = [];
  if (stopped) first.push(siteText("ch.ct.wait-stopped", "This page has stopped checking."));
  first.push(
    part
      ? siteText("ch.ct.wait-has-return-one", "HMRC has return {part} of 2. Do not send it again.", { part })
      : siteText("ch.ct.wait-has-return", "HMRC has your return. Do not send it again."),
  );
  const paragraphs = [
    paragraph(first.join(" ")),
    paragraph(
      siteText(
        "ch.ct.wait-submit-asks",
        "Submit asks HMRC for its answer every 15 minutes, for up to 30 days. We email you the receipt when HMRC accepts the return, or the reason if HMRC refuses it.",
      ),
    ),
  ];
  if (nextPart) {
    paragraphs.push(
      paragraph(
        stopped
          ? nextWaitsText(part, nextPart)
          : siteText("ch.ct.wait-two", "Keep this page open. Return {next} of 2 goes to HMRC when HMRC accepts return {part} of 2.", {
              part,
              next: nextPart,
            }),
      ),
    );
  } else if (!stopped) paragraphs.push(paragraph(siteText("ch.ct.wait-may-close", "You can close this page.")));
  if (stopped) {
    const query = new URLSearchParams({ filing: correlationId, kind: "ct600", ...(clientId ? { clientId } : {}) });
    const link = { id: "returnWaitLink", href: `filings.html?${query}` };
    paragraphs.push(create("p", {}, create("a", link, siteText("ch.ct.wait-see-return", "See where the return is"))));
  }
  return paragraphs;
}

/**
 * What the page says of a return that HMRC gave no answer to.
 * @param {object} outcome
 * @param {string} outcome.correlationId
 * @param {number} [outcome.part] - which of the two returns of a long period
 * @param {number} [outcome.nextPart] - the return that waits for this one to be accepted
 * @returns {HTMLElement[]}
 */
export function noAnswerText({ correlationId, part, nextPart, paragraph }) {
  if (!part) {
    return [
      paragraph(
        siteText(
          "ch.filing.ct-status-no-answer",
          "HMRC gave no final answer to the return with correlation ID {id} in the 30 days after it was sent, so Submit has stopped asking. Before you file it again, ask HMRC's Online Services Helpdesk whether it has the return.",
          { id: correlationId },
        ),
      ),
    ];
  }
  const answer = siteText(
    "ch.ct.no-answer-part",
    "HMRC gave no final answer to return {part} of 2, with correlation ID {id}, in the 30 days after it was sent, so Submit has stopped asking. Before you send it again, ask HMRC's Online Services Helpdesk whether it has the return.",
    { part, id: correlationId },
  );
  return [paragraph(answer), ...(nextPart ? [paragraph(nextWaitsText(part, nextPart))] : [])];
}
