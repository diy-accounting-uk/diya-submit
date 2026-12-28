// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/company-tax-return-order.js
// The order in which the two returns of a long period of account go to HMRC, and the answers that close once HMRC has
// accepted the first of them.

import { DONATIONS_PAID_FIELD, PER_PERIOD_FIELD_IDS, PER_PERIOD_LOAN_QUESTION_IDS, SECOND_PERIOD_SUFFIX } from "./ct600-fields.js";
import { LOCKED_LONG_FIELDS } from "./company-tax-second-return.js";

const siteText = (...parameters) => window.siteText(...parameters);

const FIRST_COLUMN_IDS = new Set([...PER_PERIOD_FIELD_IDS, DONATIONS_PAID_FIELD.id, ...PER_PERIOD_LOAN_QUESTION_IDS]);

// Return 1 alone rests on the answers about the period before it.
const LOCKED_WITH_SECOND = LOCKED_LONG_FIELDS.filter((id) => !id.startsWith("priorPeriod"));

/**
 * Return 2 goes first when its loss is carried back into return 1: HMRC takes a claim to carry a loss back only once it has
 * the return of the period that made the loss.
 * @param {{returns?: Array<{carryBack?: object}>}|null} preview - the reviewed returns
 * @returns {[number, number]}
 */
export const orderOfReturns = (preview) => (preview?.returns?.[1].carryBack ? [2, 1] : [1, 2]);

/**
 * The controls of the form that one of the two returns was made from, without the accounts.
 * @param {HTMLFormElement} form
 * @param {number} part
 * @returns {HTMLElement[]}
 */
export function controlsOfReturn(form, part) {
  return [...form.querySelectorAll("input, select, button")].filter((control) => {
    const id = control.name || control.id;
    const rowPart = control.closest("[data-part]")?.dataset.part;
    if (rowPart) return Number(rowPart) === part;
    if (part === 1) return FIRST_COLUMN_IDS.has(id) || LOCKED_LONG_FIELDS.includes(id);
    return id.endsWith(SECOND_PERIOD_SUFFIX) || LOCKED_WITH_SECOND.includes(id);
  });
}

/** Why the answers of an accepted return are closed while the other return is still to send. */
export const returnLockText = (part) =>
  part === 1
    ? siteText("ch.ct.first-return-locked", "Return 1 is filed with HMRC. Send return 2 first, then amend return 1 from its receipt.")
    : siteText(
        "ch.ct.second-return-locked",
        "Return 2 is filed with HMRC, and return 1 holds the loss that it carries back. Send return 1 first, then amend return 2 from its receipt.",
      );
