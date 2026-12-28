// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/company-tax-loss-claims.js
// The claims for a trading loss on the Company Tax Return form: which of them the law gives the company, and the amount of
// each. A claim is for the whole of what the profits allow (Corporation Tax Act 2010, section 37), so no amount is typed.

import { periodFieldId } from "./ct600-fields.js";
import { isIsoDate, twelveMonthsBefore } from "./long-period.js";
import {
  CARRY_BACK_CLAIM_FIELD,
  LOSS_CLAIM_AMOUNTS,
  LOSS_CLAIM_FIELD,
  LOSS_PERIOD_QUESTIONS,
  PREVIOUS_PERIOD_TRADE_QUESTIONS,
} from "./company-tax-loss-fields.js";

const PARTS = [1, 2];
const element = (id) => document.getElementById(id);

/** The fields of the fold, in its order. */
export const TRADING_LOSS_IDS = [
  "lossesBroughtForward",
  "lossesBroughtForwardAgainstTotalProfits",
  ...LOSS_PERIOD_QUESTIONS,
  "lossOutsideUk",
  LOSS_CLAIM_FIELD,
  "lossAgainstTotalProfits",
  CARRY_BACK_CLAIM_FIELD,
  "priorPeriodStart",
  ...PREVIOUS_PERIOD_TRADE_QUESTIONS,
  "priorPeriodProfitsBeforeDonations",
  "priorPeriodDonations",
  "priorPeriodAssociatedCompanies",
  "priorPeriodFrankedInvestmentIncome",
  "lossCarriedBack",
];

/** The claims under section 37 and what they rest on, which the last fields of the fold hold. */
export const LOSS_CLAIM_IDS = TRADING_LOSS_IDS.slice(TRADING_LOSS_IDS.indexOf(LOSS_CLAIM_FIELD));

const noneOf = (ids) => Object.fromEntries(ids.flatMap((id) => PARTS.map((part) => [periodFieldId(id, part), "0"])));

// The claims that the law gives the company: none for a trade wholly outside the UK, and a loss carried back brings the
// claim against the period's own profits with it.
function offerLossClaims() {
  const isOutsideUk = element("lossOutsideUk").checked;
  element("lossClaims").hidden = isOutsideUk;
  for (const part of PARTS) {
    const claim = element(periodFieldId(LOSS_CLAIM_FIELD, part));
    const carryBack = element(periodFieldId(CARRY_BACK_CLAIM_FIELD, part));
    if (isOutsideUk) {
      claim.checked = false;
      carryBack.checked = false;
    }
    if (carryBack.checked) claim.checked = true;
    // Return 1's claims are closed while return 2 is sent.
    claim.disabled = carryBack.checked || carryBack.disabled;
  }
}

// The answers on the previous period that Submit fills in until the person, or last year's return, gives them.
const FILLED_IN = {
  priorPeriodStart: () => {
    const periodStart = element("periodStart").value;
    return isIsoDate(periodStart) ? twelveMonthsBefore(periodStart) : "";
  },
  priorPeriodAssociatedCompanies: () => element("associatedCompanies").value,
};

document.addEventListener(
  "input",
  ({ target }) => {
    if (target.id in FILLED_IN) target.toggleAttribute("data-given", target.value !== "");
  },
  { capture: true },
);

// The names of the answers that the person gave, kept with the form's answers. An answer can equal the one that Submit fills
// in, so its value alone does not say whose it is when the saved answers are opened again.
const GIVEN_FIELD = "previousPeriodGiven";

function keepGivenNames() {
  let kept = element(GIVEN_FIELD);
  if (!kept) {
    kept = Object.assign(document.createElement("input"), { type: "hidden", id: GIVEN_FIELD });
    element("lossClaims").append(kept);
  }
  kept.value = Object.keys(FILLED_IN)
    .filter((id) => element(id).hasAttribute("data-given"))
    .join(" ");
}

// A filled-in answer follows what it is filled in from, and is empty while return 1 carries no loss back. Restored answers
// give no input event, and those of an earlier version hold no names: there, an answer other than the one filled in is the
// person's.
function fillInPreviousPeriod() {
  const claim = element(CARRY_BACK_CLAIM_FIELD);
  if (claim.disabled) return;
  for (const [id, filledIn] of Object.entries(FILLED_IN)) {
    const control = element(id);
    const answer = filledIn();
    if (control === document.activeElement) continue;
    if (control.value === "") control.removeAttribute("data-given");
    else if (![answer, control.dataset.filledIn].includes(control.value)) control.setAttribute("data-given", "");
    if (control.hasAttribute("data-given")) continue;
    control.value = claim.checked ? answer : "";
    control.dataset.filledIn = control.value;
  }
}

/**
 * Each claimed amount follows its claim: the whole of what may be claimed, or 0. What may be carried back is what the claims
 * against each period's own profits leave.
 * @param {{readValues: () => object, lossesWith: (values: object) => object[]|null}} form - the form's answers, and what each
 *   accounting period's return says of its losses with the given ones
 */
export function workLossClaims({ readValues, lossesWith }) {
  offerLossClaims();
  fillInPreviousPeriod();
  keepGivenNames();
  const work = (claimField, claimable, answers) => {
    const values = readValues();
    const isClaimed = (part) => values[periodFieldId(claimField, part)] === true;
    const losses = PARTS.some(isClaimed) ? lossesWith({ ...values, ...answers }) : null;
    for (const part of PARTS) {
      const amount = isClaimed(part) ? losses?.[part - 1]?.[claimable] : 0;
      if (amount !== undefined) element(periodFieldId(LOSS_CLAIM_AMOUNTS[claimField], part)).value = String(amount);
    }
  };
  work(
    LOSS_CLAIM_FIELD,
    "claimableAgainstTotalProfits",
    noneOf(["lossAgainstTotalProfits", "lossesBroughtForwardAgainstTotalProfits", "lossCarriedBack"]),
  );
  work(CARRY_BACK_CLAIM_FIELD, "claimableAgainstPreviousPeriod", noneOf(["lossCarriedBack"]));
}

/**
 * What each accounting period's return says of its losses, or null while the figures do not work.
 * @param {object} bundle - the books bundle, which works a return out from its figures
 * @param {object} figures
 * @param {Record<number, object>} taxDataByYear
 * @param {string} today - ISO date
 * @returns {object[]|null}
 */
export function lossesOfReturns(bundle, figures, taxDataByYear, today) {
  try {
    const returns = figures.accountingPeriods
      ? bundle.deriveLongPeriodReturns(figures, taxDataByYear, { today })
      : [bundle.deriveCt600FromFigures(figures, taxDataByYear, { today })];
    return returns.map(({ losses }) => losses);
  } catch {
    return null;
  }
}

/**
 * What kept answers say of the claims beyond the fields' own values: answers kept from before a claim was asked for hold its
 * amount alone, and the answers on the previous period that the person gave stay theirs.
 */
export function restoreLossClaims(values) {
  const given = values[GIVEN_FIELD]?.split(" ") ?? [];
  for (const id of Object.keys(FILLED_IN)) element(id).toggleAttribute("data-given", given.includes(id));
  for (const [claimField, amountField] of Object.entries(LOSS_CLAIM_AMOUNTS)) {
    for (const part of PARTS) {
      const claim = periodFieldId(claimField, part);
      if (values[claim] === undefined) element(claim).checked = Number(values[periodFieldId(amountField, part)] ?? 0) > 0;
    }
  }
}
