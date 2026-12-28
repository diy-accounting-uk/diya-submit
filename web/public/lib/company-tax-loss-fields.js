// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/company-tax-loss-fields.js
// The trading losses of the Company Tax Return form: the claims, the amounts worked out for them and the fields. The other
// fields of the form are in ct600-fields.js.

// page-chrome.js gives the text in the chosen language; without it (under Node, or a test that stubs
// the chrome) the English stands.
function siteText(id, english, values) {
  if (globalThis.siteText) return globalThis.siteText(id, english, values);
  return english.replace(/\{([a-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
}

/** What the form asks for when the loss is carried back with no profits to set it against. */
export const CARRY_BACK_NEEDS_PROFITS = siteText(
  "ch.ct600.carry-back-needs-profits",
  "Enter the previous period's profits before donations, from box 300 of its return. With none, there is nothing to set the loss against, so untick the claim to carry it back",
);

/** What the form asks for in its place when the previous period is under 12 months, so that an earlier one can take the loss. */
export const CARRY_BACK_NEEDS_PROFITS_OR_EARLIER_PERIOD = siteText(
  "ch.ct600.carry-back-needs-profits-or-earlier-period",
  "Enter the previous period's profits before donations, from box 300 of its return. With none, the loss can still go back: that period is shorter than 12 months, so the part of the 12 months before it can take the loss. Untick the claim here, and claim the loss in an amended return for that earlier period",
);

/**
 * How much of the loss goes back, to which period, and how the claim reaches HMRC. Return 2 of a long period of account goes
 * back to return 1, which Submit sends with the claim in it. An earlier return is not in this filing.
 * @param {{carryBack: {amount: number, priorPeriodStart: string, priorPeriodEnd: string, lossLeftForPeriodBefore: number}, periodOfAccount?: {periodStart: string}}} derived
 * @param {(isoDate: string) => string} dayText
 * @param {{isFiled?: boolean}} [stage] - isFiled once HMRC has accepted the return
 * @returns {string}
 */
function carryBackRule({ carryBack, periodOfAccount }, dayText, { isFiled = false } = {}) {
  const words = {
    amount: carryBack.amount.toLocaleString("en-GB"),
    start: dayText(carryBack.priorPeriodStart),
    end: dayText(carryBack.priorPeriodEnd),
  };
  if (carryBack.priorPeriodStart === periodOfAccount?.periodStart) {
    return siteText(
      "ch.ct.carry-back-to-return-1",
      "£{amount} of the loss is set against return 1, {start} to {end}, in its box 275 with box 280 ticked. Return 1 already charges the tax that is left after the claim.",
      words,
    );
  }
  const claim = isFiled
    ? siteText(
        "ch.ct.carry-back-rule-filed",
        "£{amount} of the loss is set against the period {start} to {end}. HMRC pays the tax back only when you claim it: send an amended return for that period, with the loss in box 275 and box 280 ticked, or a letter to HMRC.",
        words,
      )
    : siteText(
        "ch.ct.carry-back-rule",
        "£{amount} of the loss is set against the period {start} to {end}. After HMRC accepts this return, claim it in an amended return for that period, with the loss in box 275 and box 280 ticked, or in a letter to HMRC.",
        words,
      );
  if (carryBack.lossLeftForPeriodBefore === 0) return claim;
  const left = siteText(
    "ch.ct.carry-back-loss-left",
    "£{left} of the loss is left. That period is shorter than 12 months, so the part of the 12 months before it can take more: claim that in a letter to HMRC. The losses carried forward shown here do not take that claim off.",
    { left: carryBack.lossLeftForPeriodBefore.toLocaleString("en-GB") },
  );
  return `${claim} ${left}`;
}

/**
 * What a return's trading losses come to, for the worked tax, the review and the filed copy: the loss carried forward, and what
 * the claim to carry a loss back is worth, with how it is claimed. Return 1 of two is sent with the claim in it, so there the
 * claim lowers the tax that return 1 charges, and HMRC has nothing to repay.
 * @param {{losses: {totalCarriedForward: number}, carryBack?: object, periodOfAccount?: {periodStart: string}}} derived
 * @param {(isoDate: string) => string} dayText
 * @param {{isFiled?: boolean}} [stage] - isFiled once HMRC has accepted the return
 * @returns {{id: string, label: string, amount: number, rule: string}[]}
 */
export function lossRows(derived, dayText, stage) {
  const { losses, carryBack, periodOfAccount } = derived;
  const rows = [];
  if (losses.totalCarriedForward > 0) {
    rows.push({
      id: "CarriedForward",
      label: siteText("ch.ct.losses-carried", "Trading losses carried forward"),
      amount: losses.totalCarriedForward,
      rule: siteText("ch.ct.losses-carried-rule", "The loss of this period and the losses brought forward that no claim uses"),
    });
  }
  if (carryBack) {
    rows.push({
      id: "CarryBack",
      label:
        carryBack.priorPeriodStart === periodOfAccount?.periodStart
          ? siteText("ch.ct.carry-back-off-return-1", "Corporation Tax that the carry-back claim takes off return 1")
          : siteText("ch.ct.carry-back", "Corporation Tax repayable on the carry-back claim"),
      amount: carryBack.taxRepayable,
      rule: carryBackRule(derived, dayText, stage),
    });
  }
  return rows;
}

/** The loss rows of a filed copy, which names the loss carried back too: it is in no box of the return that makes the claim. */
export function filedLossRows(derived, dayText) {
  const { carryBack } = derived;
  const label = siteText("ch.ct600.loss-carried-back", "Trading loss carried back to the previous period");
  return [...(carryBack ? [{ label, amount: carryBack.amount }] : []), ...lossRows(derived, dayText, { isFiled: true })];
}

const ADJUSTED_LOSS_LABELS = {
  adjustedProfitBeforeAccountingPeriodAdjustments: siteText(
    "ch.ct.line-loss-before-apportionment",
    "Adjusted loss before the time apportionment",
  ),
  adjustedProfitBeforeCapitalAllowances: siteText("ch.ct.line-loss-before-allowances", "Adjusted loss before capital allowances"),
};

/**
 * The label of a computation line. A line below zero is a loss, and the last one names the box that holds the loss.
 * @param {{field: string, meaning: string}} line - one of COMPUTATION_LINES
 * @param {{computationLines: object, boxes: object}} derived
 * @returns {string}
 */
export function computationLineLabel({ field, meaning }, { computationLines, boxes }) {
  if (field in ADJUSTED_LOSS_LABELS && computationLines[field] < 0) return ADJUSTED_LOSS_LABELS[field];
  if (field !== "adjustedProfit" || computationLines.adjustedProfit >= 0) return meaning;
  return siteText("ch.ct.line-adjusted-loss", "Adjusted trading loss (box {box})", { box: boxes[790] === undefined ? 780 : 790 });
}

/** The answer that claims the period's trading loss against its total profits. Box 275 then holds the whole claim. */
export const LOSS_CLAIM_FIELD = "claimLossAgainstTotalProfits";

/** The answer that carries the rest of the period's trading loss back. It makes the claim against the period's own profits too. */
export const CARRY_BACK_CLAIM_FIELD = "claimLossCarriedBack";

/** Box 45, which HMRC asks for on the return that carries a loss back, as a row of the return's boxes. */
export const EARLIER_PERIOD_BOX = {
  box: 45,
  label: siteText("ch.ct600.box-45", "Claim or relief affecting an earlier period"),
  kind: "worked",
  section: "period",
  rule: siteText(
    "ch.ct600.box-45-rule",
    "Box 45 is ticked when this return carries a trading loss back, because the claim reduces the Corporation Tax of an earlier period",
  ),
  anchor: "claim-or-relief-affecting-an-earlier-period",
};

/** The questions about the period that made the loss in box 285, which the form asks when that box has a figure. */
export const LOSS_PERIOD_QUESTIONS = ["lossBroughtForwardSinceApril2017", "lossBroughtForwardOutsideUk"];

/** The questions about the trade in the previous period, which the form asks when a loss is carried back to it. */
export const PREVIOUS_PERIOD_TRADE_QUESTIONS = ["priorPeriodTradeCarriedOn", "priorPeriodTradeInUk"];

/** What the form asks for when it shows a question about a loss and the question has no answer. */
export const LOSS_QUESTION_NEEDS_ANSWER = {
  priorPeriodTradeCarriedOn: siteText(
    "ch.ct600.prior-period-trade-carried-on-needed",
    "Say whether the company carried on the trade in the previous period",
  ),
  priorPeriodTradeInUk: siteText(
    "ch.ct600.prior-period-trade-in-uk-needed",
    "Say whether any of the trade was carried on in the UK in the previous period",
  ),
  lossBroughtForwardSinceApril2017: siteText(
    "ch.ct600.loss-since-april-2017-needed",
    "Say whether the period that made the loss in box 285 began on or after 1 April 2017",
  ),
  lossBroughtForwardOutsideUk: siteText(
    "ch.ct600.loss-brought-forward-outside-uk-needed",
    "Say whether the whole trade was carried on outside the UK in the period that made the loss in box 285",
  ),
};

/** Each claim for a trading loss, with the field that holds the amount worked out for it. */
export const LOSS_CLAIM_AMOUNTS = { [LOSS_CLAIM_FIELD]: "lossAgainstTotalProfits", [CARRY_BACK_CLAIM_FIELD]: "lossCarriedBack" };

/**
 * The fields in the form's order.
 * @param {{boxLabel: (box: number) => string, guideUrl: (anchor: string) => string, moneyHint: string}} form - the form's own words
 * @returns {object[]}
 */
export function tradingLossFields({ boxLabel, guideUrl, moneyHint }) {
  return [
    {
      id: "lossesBroughtForward",
      section: "reliefs",
      figure: "lossesBroughtForward",
      box: 160,
      type: "whole-pounds",
      label: siteText("ch.ct600.trading-losses-brought-forward", "Trading losses brought forward"),
      hint: `${moneyHint}. ${siteText("ch.ct600.trading-losses-brought-forward-hint", "The losses available. Box 160 is the part set against trading profits; the rest is carried forward.")}`,
      default: "0",
    },
    {
      id: LOSS_CLAIM_FIELD,
      section: "reliefs",
      box: 275,
      type: "checkbox",
      label: siteText("ch.ct600.claim-loss-against-total-profits", "Claim this period's trading loss against its other profits"),
      hint: siteText(
        "ch.ct600.claim-loss-against-total-profits-hint",
        "Bank interest is one of the other profits. The claim takes as much of the loss as those profits allow, and the law does not let a company claim a part of it (Corporation Tax Act 2010, section 37). Leave it unticked to carry the whole loss forward.",
      ),
    },
    {
      id: "lossAgainstTotalProfits",
      section: "reliefs",
      figure: "lossAgainstTotalProfits",
      box: 275,
      type: "whole-pounds",
      isWorked: true,
      label: boxLabel(275),
      hint: siteText("ch.ct600.loss-against-total-profits-worked-hint", "Worked out from the claim above. It is 0 with no claim."),
      default: "0",
    },
    {
      id: "lossesBroughtForwardAgainstTotalProfits",
      section: "reliefs",
      figure: "lossesBroughtForwardAgainstTotalProfits",
      box: 285,
      type: "whole-pounds",
      label: boxLabel(285),
      hint: `${moneyHint}. ${siteText("ch.ct600.losses-brought-forward-against-total-profits-hint", "Losses brought forward that the trading profit did not take, claimed against the period's other profits. With a figure here, the form asks two questions about the period that made the loss.")}`,
      default: "0",
    },
    {
      id: "lossBroughtForwardSinceApril2017",
      section: "reliefs",
      figure: "lossBroughtForwardSinceApril2017",
      type: "choice",
      startsUnanswered: true,
      label: siteText("ch.ct600.loss-since-april-2017", "Did the period that made the loss in box 285 begin on or after 1 April 2017?"),
      hint: siteText(
        "ch.ct600.loss-since-april-2017-hint",
        "Answer No when any of the loss in box 285 is from an earlier period. An earlier loss goes against the profits of the same trade alone (Corporation Tax Act 2010, sections 45 and 45A).",
      ),
      reference: "Box 285",
      termSource: guideUrl("trading-losses-carried-forward-and-claimed-against-total-profits"),
    },
    {
      id: "lossBroughtForwardOutsideUk",
      section: "reliefs",
      figure: "lossBroughtForwardOutsideUk",
      type: "choice",
      startsUnanswered: true,
      label: siteText(
        "ch.ct600.loss-brought-forward-outside-uk",
        "Was the whole trade carried on outside the UK in the period that made the loss in box 285?",
      ),
      hint: siteText(
        "ch.ct600.loss-brought-forward-outside-uk-hint",
        "Answer for the period that made the loss, also when the trade has moved since. A loss of a trade wholly outside the UK goes against the profits of the same trade alone (Corporation Tax Act 2010, sections 45A and 45B).",
      ),
      reference: "Box 285",
      termSource: guideUrl("trading-losses-carried-forward-and-claimed-against-total-profits"),
    },
    {
      id: CARRY_BACK_CLAIM_FIELD,
      section: "reliefs",
      type: "checkbox",
      label: siteText("ch.ct600.claim-loss-carried-back", "Carry the rest of this period's trading loss back to the previous period"),
      hint: siteText(
        "ch.ct600.claim-loss-carried-back-hint",
        "This period's other profits take the loss first, so the claim above goes with this one. The previous period's profits then take as much of the rest as they allow, and the law does not let a company claim a part of it (Corporation Tax Act 2010, section 37). The claim lowers the Corporation Tax of that period, shown with the tax worked out. Leave it unticked to carry the rest forward.",
      ),
      reference: "Boxes 275 and 280 of the previous period's return",
      termSource: guideUrl("amounts-carried-back-from-later-accounting-periods"),
    },
    {
      id: "priorPeriodStart",
      section: "reliefs",
      figure: "priorPeriodStart",
      type: "date",
      label: siteText("ch.ct600.prior-period-start", "First day of the previous period"),
      hint: siteText(
        "ch.ct600.prior-period-start-hint",
        "Needed only to carry a loss back. Submit fills in the day 12 months before this period starts. Change it when the last return covered less than 12 months. When you file two returns, this and the next six answers are for return 1 alone, because return 2's loss goes back to return 1.",
      ),
      reference: "Box 30 of the previous return",
      termSource: guideUrl("and-35-period-of-the-return"),
    },
    {
      id: "priorPeriodTradeCarriedOn",
      section: "reliefs",
      figure: "priorPeriodTradeCarriedOn",
      type: "choice",
      startsUnanswered: true,
      label: siteText("ch.ct600.prior-period-trade-carried-on", "Did the company carry on the same trade in the previous period?"),
      hint: siteText(
        "ch.ct600.prior-period-trade-carried-on-hint",
        "A loss goes back only to a period in which the company carried on the trade that made it (Corporation Tax Act 2010, section 37(6)).",
      ),
      reference: "Boxes 275 and 280 of the previous period's return",
      termSource: guideUrl("amounts-carried-back-from-later-accounting-periods"),
    },
    {
      id: "priorPeriodTradeInUk",
      section: "reliefs",
      figure: "priorPeriodTradeInUk",
      type: "choice",
      startsUnanswered: true,
      label: siteText("ch.ct600.prior-period-trade-in-uk", "Was any of the trade carried on in the UK in the previous period?"),
      hint: siteText(
        "ch.ct600.prior-period-trade-in-uk-hint",
        "Answer No only when the whole trade was carried on outside the UK in that period. A loss does not go back to such a period (Corporation Tax Act 2010, section 37(6)).",
      ),
      reference: "Boxes 275 and 280 of the previous period's return",
      termSource: guideUrl("amounts-carried-back-from-later-accounting-periods"),
    },
    {
      id: "priorPeriodProfitsBeforeDonations",
      section: "reliefs",
      figure: "priorPeriodProfitsBeforeDonations",
      type: "whole-pounds",
      label: siteText("ch.ct600.prior-period-profits-before-donations", "Previous period's profits before donations"),
      hint: `${moneyHint}. ${siteText("ch.ct600.prior-period-profits-before-donations-hint", "Box 300 of that period's return. The loss is set against these profits, and the donations then take what profit is left (Corporation Tax Act 2010, sections 37 and 189).")}`,
      default: "0",
      reference: "Box 300 of the previous return",
      termSource: guideUrl("profits-before-qualifying-donations-and-group-relief"),
    },
    {
      id: "priorPeriodDonations",
      section: "reliefs",
      figure: "priorPeriodDonations",
      type: "whole-pounds",
      label: siteText("ch.ct600.prior-period-donations", "Previous period's donations"),
      hint: `${moneyHint}. ${siteText("ch.ct600.prior-period-donations-hint", "Box 305 of that period's return. The repayment is worked out from both boxes. It does not take group relief in box 310 into account.")}`,
      default: "0",
      reference: "Box 305 of the previous return",
      termSource: guideUrl("qualifying-donations"),
    },
    {
      id: "priorPeriodAssociatedCompanies",
      section: "reliefs",
      figure: "priorPeriodAssociatedCompanies",
      type: "count",
      label: siteText("ch.ct600.prior-period-associated-companies", "Previous period's associated companies"),
      hint: siteText(
        "ch.ct600.prior-period-associated-companies-hint",
        "The number in that period's return. Submit fills in this period's number. Change it when that period had a different number, because the repayment depends on it.",
      ),
      reference: "Box 326 of the previous return",
      termSource: guideUrl("number-of-associated-companies-in-this-period"),
    },
    {
      id: "priorPeriodFrankedInvestmentIncome",
      section: "reliefs",
      figure: "priorPeriodFrankedInvestmentIncome",
      type: "whole-pounds",
      label: siteText("ch.ct600.prior-period-franked-investment-income", "Previous period's franked investment income"),
      hint: `${moneyHint}. ${siteText("ch.ct600.prior-period-franked-investment-income-hint", "Box 620 of that period's return. It counts with the profits towards the limits of marginal relief, so the repayment depends on it (Corporation Tax Act 2010, section 18L). Leave it at 0 when that return has no box 620.")}`,
      default: "0",
      reference: "Box 620 of the previous return",
      termSource: guideUrl("franked-investment-income-or-exempt-abgh-distributions"),
    },
    {
      id: "lossCarriedBack",
      section: "reliefs",
      figure: "lossCarriedBack",
      type: "whole-pounds",
      isWorked: true,
      label: siteText("ch.ct600.loss-carried-back", "Trading loss carried back to the previous period"),
      hint: siteText(
        "ch.ct600.loss-carried-back-worked-hint",
        "Worked out from the claim and the previous period's profits. It is 0 with no claim.",
      ),
      default: "0",
      reference: "Boxes 275 and 280 of the previous period's return",
      termSource: guideUrl("amounts-carried-back-from-later-accounting-periods"),
    },
    {
      id: "lossOutsideUk",
      section: "reliefs",
      figure: "lossOutsideUk",
      type: "checkbox",
      label: siteText("ch.ct600.loss-outside-uk", "The trade is carried on wholly outside the UK"),
      hint: siteText(
        "ch.ct600.loss-outside-uk-hint",
        "Tick it when the whole trade is carried on outside the UK. The trading loss then goes in box 790 instead of box 780, and the company cannot claim it against the profits of this period or carry it back (Corporation Tax Act 2010, section 37(5)).",
      ),
      reference: "Box 780 or 790",
      termSource: guideUrl("losses-of-trades-carried-on-wholly-outside-the-uk-amount"),
    },
  ];
}
