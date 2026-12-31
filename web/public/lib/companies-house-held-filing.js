// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/companies-house-held-filing.js
// A filing route refuses a filing with a 409 while an earlier filing of the same company and kind
// holds its lock, and names the earlier submission. Only a recorded decision gives the lock back,
// and a filing under the customer's own presenter is decided only when its page asks. So a page
// that meets the refusal asks the status route about the earlier submission once: a decided
// filing is recorded there, which gives the lock back, and the page shows the decision and offers
// to file again. A filing still pending keeps the refusal's wait message. A route also refuses a filing
// that Companies House has accepted before; that refusal says when it was sent, and names the receipt.

import { longDateText } from "./long-period.js";
import { todayInLondon } from "./approval-date-check.js";

export const FILING_IN_PROGRESS_CODE = "COMPANIES_HOUSE_FILING_IN_PROGRESS";
export const FILING_ACCEPTED_CODE = "COMPANIES_HOUSE_FILING_ACCEPTED";

function siteText(id, english, values) {
  if (window.siteText) return window.siteText(id, english, values);
  return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
}

/**
 * Whether an error is the refusal of a filing while an earlier one holds its lock.
 * @param {Error & {status?: number, body?: object}} error
 * @returns {boolean}
 */
export function isFilingInProgress(error) {
  return error?.status === 409 && error.body?.code === FILING_IN_PROGRESS_CODE;
}

/**
 * Whether an error is the refusal of a filing that Companies House has already accepted.
 * @param {Error & {status?: number, body?: object}} error
 * @returns {boolean}
 */
export function isFilingAccepted(error) {
  return error?.status === 409 && error.body?.code === FILING_ACCEPTED_CODE;
}

/**
 * Ask the status route once about the earlier filing a refusal names. The refusal of an accepted filing holds the answer,
 * so nothing is asked.
 * @param {Error & {body?: object}} error - a refusal isFilingInProgress or isFilingAccepted accepts
 * @param {function(string): Promise<object>} poll - the page's own status call for one submission
 * @returns {Promise<{submissionNumber: string|null, outcome: object|null, decided: boolean}>}
 */
export async function askAboutHeldFiling(error, poll) {
  if (isFilingAccepted(error)) {
    const { receiptId, sentAt, accounts } = error.body;
    // A receipt's id is the time its filing was sent and the submission's number.
    const number = receiptId.slice(receiptId.indexOf("Z-") + 2);
    return {
      submissionNumber: number,
      outcome: { submissionNumber: number, statusCode: "ACCEPT", receiptId, sentAt, accounts },
      decided: true,
    };
  }
  const submissionNumber = error.body?.submissionNumber || null;
  if (!submissionNumber) return { submissionNumber, outcome: null, decided: false };
  let outcome;
  try {
    outcome = await poll(submissionNumber);
  } catch (pollError) {
    console.error("Companies House status of the earlier filing could not be read:", pollError);
    return { submissionNumber, outcome: null, decided: false };
  }
  const decided = window.companiesHouseGatewayPoll.isSettled(outcome) || window.companiesHouseRejections.notReceived(outcome.rejections);
  return { submissionNumber, outcome, decided };
}

/**
 * Whether Companies House accepted the earlier filing, so that another send would file it twice.
 * @param {{outcome: object|null}} held
 */
export function isHeldFilingAccepted(held) {
  return held.outcome?.statusCode === "ACCEPT";
}

function paragraph(text, className) {
  const element = document.createElement("p");
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

/**
 * Write into a container when Companies House accepted a filing that was sent again, with its receipt. An outcome that a
 * page's own send reached has no such day, and leaves the container as it is.
 * @param {HTMLElement} container
 * @param {{submissionNumber: string, receiptId: string, sentAt?: string}|null} outcome
 */
export function showAcceptedBefore(container, outcome) {
  if (!outcome?.sentAt) return;
  const { submissionNumber, receiptId, sentAt } = outcome;
  const receipt = document.createElement("a");
  receipt.id = "acceptedFilingReceipt";
  receipt.href = `../hmrc/receipt/receipts.html?${new URLSearchParams({ receipt: receiptId + ".json" })}`;
  receipt.textContent = siteText("ch.held.accepted-receipt", "See its receipt");
  const line = document.createElement("p");
  line.append(receipt);
  container.hidden = false;
  container.className = "outcome outcome--ok";
  container.replaceChildren(
    paragraph(
      siteText(
        "ch.held.accepted-before",
        "You sent this filing on {date} (submission {number}), and Companies House accepted it. Nothing more has been sent.",
        { date: longDateText(todayInLondon(new Date(sentAt))), number: submissionNumber },
      ),
      "outcome__title",
    ),
    line,
  );
}

// A button of the box, pressed once.
function actionButton(id, text, onPress) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn";
  button.id = id;
  button.textContent = text;
  button.addEventListener("click", () => {
    button.disabled = true;
    onPress();
  });
  return button;
}

/**
 * Write what the page learnt about the earlier filing into a container. A rejected filing, or one
 * Companies House never received, gets its reasons and a File again button; an accepted one says
 * nothing more was sent; a pending one, one whose status could not be read, or one that has no
 * submission number yet, keeps the wait message. A filing accepted before says when it was sent, and links its receipt.
 * @param {HTMLElement} container
 * @param {{submissionNumber: string|null, outcome: object|null, decided: boolean}} held
 * @param {Error & {body?: object}} error - the refusal
 * @param {function(): void} onRefile - files again
 * @param {function(): void} [onTryAgain] - for a page with no other button to press while the filing is pending: asks for
 *   the result of the earlier filing again, or files again when it has no submission number to ask about
 * @returns {boolean} whether File again is offered
 */
export function showHeldFiling(container, held, error, onRefile, onTryAgain) {
  const { submissionNumber, outcome, decided } = held;
  container.hidden = false;
  if (!decided) {
    container.className = "outcome";
    container.replaceChildren(
      paragraph(
        submissionNumber
          ? siteText(
              "ch.held.pending",
              "Your earlier filing (submission {number}) is still with Companies House. Wait for its result, then try again. Nothing more has been sent.",
              { number: submissionNumber },
            )
          : siteText(
              "ch.held.no-number-yet",
              "An earlier filing of this is on its way to Companies House. Wait a few minutes, then file again to see its result. Nothing more has been sent.",
            ),
        "outcome__title",
      ),
      ...(onTryAgain
        ? [
            actionButton(
              "tryAgainBtn",
              submissionNumber ? siteText("ch.held.try-again", "Try again") : siteText("ch.held.refile", "File again"),
              onTryAgain,
            ),
          ]
        : []),
    );
    return false;
  }
  if (isHeldFilingAccepted(held)) {
    container.className = "outcome outcome--ok";
    if (outcome.sentAt) {
      showAcceptedBefore(container, outcome);
      return false;
    }
    container.replaceChildren(
      paragraph(
        siteText("ch.held.accepted", "Companies House accepted your earlier filing (submission {number}). Nothing more has been sent.", {
          number: submissionNumber,
        }),
        "outcome__title",
      ),
    );
    return false;
  }
  const notReceived = window.companiesHouseRejections.notReceived(outcome.rejections);
  container.className = "outcome outcome--error";
  container.replaceChildren(
    paragraph(
      notReceived
        ? siteText(
            "ch.held.not-received",
            "Companies House did not receive your earlier filing (submission {number}). You can file again now.",
            { number: submissionNumber },
          )
        : siteText("ch.held.rejected", "Companies House rejected your earlier filing (submission {number}). You can file again now.", {
            number: submissionNumber,
          }),
      "outcome__title",
    ),
    ...(notReceived
      ? []
      : (outcome.rejections || []).map((rejection) => {
          const reason = paragraph(window.companiesHouseRejections.rejectionText(rejection));
          reason.lang = "en";
          return reason;
        })),
    actionButton("refileBtn", siteText("ch.held.refile", "File again"), () => {
      container.className = "";
      container.replaceChildren();
      onRefile();
    }),
  );
  return true;
}

/**
 * Write what the page learnt about the earlier filing beside the page's own button that files. The person has one button to
 * press: File again in the box once the earlier filing is rejected, the page's own while it is pending, and none once it is
 * accepted.
 * @param {HTMLElement} container
 * @param {{submissionNumber: string|null, outcome: object|null, decided: boolean}} held
 * @param {Error & {body?: object}} error - the refusal
 * @param {HTMLButtonElement} fileButton - the page's own button
 */
export function showHeldFilingByButton(container, held, error, fileButton) {
  const offersRefile = showHeldFiling(container, held, error, () => {
    fileButton.style.display = "";
    fileButton.click();
  });
  fileButton.style.display = offersRefile || isHeldFilingAccepted(held) ? "none" : "";
}
