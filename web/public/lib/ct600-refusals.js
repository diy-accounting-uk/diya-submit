// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/ct600-refusals.js
// The refusals of the Company Tax Return's figures in the reader's language. The model gives each refusal a code and the
// values in its sentence (app/services/ct600Figures.js and ct600LongPeriod.js), and the API answers with that sentence.

import { LOSS_QUESTION_NEEDS_ANSWER } from "./company-tax-loss-fields.js";
import { isIsoDate, longDateText } from "./long-period.js";

// page-chrome.js gives the text in the chosen language; without it (under Node, or a test that stubs
// the chrome) the English stands.
function siteText(id, english, values) {
  if (globalThis.siteText) return globalThis.siteText(id, english, values);
  return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
}

/** Each code's words. A question with no answer reads as the form asks for it, because the model's sentence names the API's field. */
export const REFUSAL_WORDS = {
  "other-pages": () =>
    siteText(
      "ch.ct600.refusal-other-pages",
      "A supplementary page other than CT600A, or a claim, election or statement sent as a PDF, is not filed here",
    ),
  "company-type": (values) =>
    siteText("ch.ct600.refusal-company-type", "Company type {type} is not filed here; only type 0 (none of the listed types) is", values),
  "period-before-version-3": (values) =>
    siteText(
      "ch.ct600.refusal-period-before-version-3",
      "The return period starts {start}; CT600 Version 3 covers periods starting on or after {earliest}",
      values,
    ),
  "period-over-12-months": (values) =>
    siteText(
      "ch.ct600.refusal-period-over-12-months",
      "The return period {start} to {end} is longer than 12 months; a long period of account files two returns",
      values,
    ),
  "negative-turnover": () => siteText("ch.ct600.refusal-negative-turnover", "The turnover is negative"),
  "annual-investment-allowance": (values) =>
    siteText(
      "ch.ct600.refusal-annual-investment-allowance",
      "The annual investment allowance of a {days}-day period can be {most} at most.",
      values,
    ),
  "book-without-ct600": () =>
    siteText(
      "ch.ct600.refusal-book-without-ct600",
      "The book carries no CT600 sheet; only a Company (ltd) book files a Company Tax Return",
    ),
  "book-loan-relationship-debits": () =>
    siteText(
      "ch.ct600.refusal-book-loan-relationship-debits",
      "The book has net non-trading loan relationship debits; those boxes have no diya-gl cell yet",
    ),
  "loss-since-april-2017-needed": () => LOSS_QUESTION_NEEDS_ANSWER.lossBroughtForwardSinceApril2017,
  "loss-before-april-2017": () =>
    siteText(
      "ch.ct600.refusal-loss-before-april-2017",
      "A loss of a period that began before 1 April 2017 goes against the profits of the same trade alone, and not in box 285 against total profits (Corporation Tax Act 2010, sections 45 and 45A(1))",
    ),
  "loss-brought-forward-outside-uk-needed": () => LOSS_QUESTION_NEEDS_ANSWER.lossBroughtForwardOutsideUk,
  "loss-brought-forward-outside-uk": () =>
    siteText(
      "ch.ct600.refusal-loss-brought-forward-outside-uk",
      "A loss of a period in which the trade was carried on wholly outside the United Kingdom goes against the profits of that trade alone, and not in box 285 against total profits (Corporation Tax Act 2010, sections 45A(3) and 45B)",
    ),
  "loss-claim-outside-uk": () =>
    siteText(
      "ch.ct600.refusal-loss-claim-outside-uk",
      "A company whose trade is carried on wholly outside the United Kingdom cannot claim its trading loss against the total profits of this period or of an earlier one (Corporation Tax Act 2010, section 37(5))",
    ),
  "loss-claim-above-loss": (values) =>
    siteText(
      "ch.ct600.refusal-loss-claim-above-loss",
      "The loss set against this period's total profits {claimed} is more than the trading loss of the period {loss}",
      values,
    ),
  "loss-claim-above-profits": (values) =>
    siteText(
      "ch.ct600.refusal-loss-claim-above-profits",
      "The loss set against this period's total profits {claimed} is more than the profits of the period {profits}",
      values,
    ),
  "loss-claim-in-part": (values) =>
    siteText(
      "ch.ct600.refusal-loss-claim-in-part",
      "A claim against this period's total profits takes as much of the trading loss as those profits allow, {allowed}, and not a part of it, {claimed} (Corporation Tax Act 2010, section 37)",
      values,
    ),
  "loss-claim-before-carry-back": (values) =>
    siteText(
      "ch.ct600.refusal-loss-claim-before-carry-back",
      "A trading loss is set against this period's total profits, {allowed}, before any of it is carried back (Corporation Tax Act 2010, section 37)",
      values,
    ),
  "brought-forward-above-pool": (values) =>
    siteText(
      "ch.ct600.refusal-brought-forward-above-pool",
      "Losses brought forward claimed against total profits {claimed} are more than the {unused} the trading profit leaves unused",
      values,
    ),
  "loss-claims-above-profits": (values) =>
    siteText(
      "ch.ct600.refusal-loss-claims-above-profits",
      "The losses claimed in boxes 275 and 285 together, {claimed}, are more than the profits of the period, {profits}",
      values,
    ),
  "carry-back-above-loss-left": (values) =>
    siteText(
      "ch.ct600.refusal-carry-back-above-loss-left",
      "The loss carried back {carried} is more than the trading loss left after the claim against total profits, {left}",
      values,
    ),
  "previous-period-start-needed": () =>
    siteText(
      "ch.ct600.refusal-previous-period-start-needed",
      "A loss carried back needs the first day of the previous period, box 30 of its return",
    ),
  "previous-period-start-late": (values) =>
    siteText("ch.ct600.refusal-previous-period-start-late", "The previous period starts on {start}, after its last day, {end}", values),
  "previous-period-start-early": (values) =>
    siteText(
      "ch.ct600.refusal-previous-period-start-early",
      "The previous period cannot start before {earliest}, because a Company Tax Return covers 12 months at most. Enter the first day of the last return before this one",
      values,
    ),
  "previous-period-trade-needed": () => LOSS_QUESTION_NEEDS_ANSWER.priorPeriodTradeCarriedOn,
  "previous-period-without-trade": () =>
    siteText(
      "ch.ct600.refusal-previous-period-without-trade",
      "A trading loss goes back only to a period in which the company carried on the same trade (Corporation Tax Act 2010, section 37(6)(a)). Untick the claim to carry it back",
    ),
  "previous-period-trade-in-uk-needed": () => LOSS_QUESTION_NEEDS_ANSWER.priorPeriodTradeInUk,
  "previous-period-trade-outside-uk": () =>
    siteText(
      "ch.ct600.refusal-previous-period-trade-outside-uk",
      "A trading loss does not go back to a period in which the trade was carried on wholly outside the United Kingdom (Corporation Tax Act 2010, section 37(6)(b)). Untick the claim to carry it back",
    ),
  "carry-back-above-previous-profits": (values) =>
    siteText(
      "ch.ct600.refusal-carry-back-above-previous-profits",
      "The loss carried back {carried} is more than the previous period's profits {profits}",
      values,
    ),
  "carry-back-in-part": (values) =>
    siteText(
      "ch.ct600.refusal-carry-back-in-part",
      "A carry-back takes as much of the trading loss as the previous period's profits allow, {allowed}, and not a part of it, {carried} (Corporation Tax Act 2010, section 37)",
      values,
    ),
  "previous-donations-above-profits": (values) =>
    siteText(
      "ch.ct600.refusal-previous-donations-above-profits",
      "The previous period's donations {donations} are more than its profits before donations {profits}",
      values,
    ),
  "previous-associated-companies-needed": () =>
    siteText(
      "ch.ct600.refusal-previous-associated-companies-needed",
      "A loss carried back needs the number of associated companies in the previous period, box 326 of its return",
    ),
  "previous-period-rates": (values) =>
    siteText(
      "ch.ct600.refusal-previous-period-rates",
      "Submit does not hold the Corporation Tax rates of the financial year {year}, 1 April {from} to 31 March {to}, so it cannot work out the repayment for the previous period. Untick the claim to carry the loss back, file this return, and make that claim in a letter to HMRC",
      values,
    ),
  "loan-repaid-in-period": (values) =>
    siteText(
      "ch.ct600.refusal-loan-repaid-in-period",
      "The repayment on {date} is on or before the end of the period; the period's own book records it",
      values,
    ),
  "loan-repaid-after-today": (values) =>
    siteText("ch.ct600.refusal-loan-repaid-after-today", "The repayment on {date} is after today", values),
  "no-section-455-rate": (values) =>
    siteText("ch.ct600.refusal-no-section-455-rate", "No section 455 rate is held for the tax year starting 6 April {year}", values),
  "loan-relief-not-due": (values) =>
    siteText(
      "ch.ct600.refusal-loan-relief-not-due",
      "Relief on the repayment of {date} is due on {due}. Claim it from HMRC after that date.",
      values,
    ),
  "later-loss-above-profits": (values) =>
    siteText(
      "ch.ct600.refusal-later-loss-above-profits",
      "The loss carried back from the next accounting period {carried} is more than the profits this period's other claims leave",
      values,
    ),
  "profit-differs-from-book": (values) =>
    siteText(
      "ch.ct600.refusal-profit-differs-from-book",
      "The computation's adjusted trading profit {computed} disagrees with the working sheet's {book}",
      values,
    ),
  "loss-differs-from-book": (values) =>
    siteText(
      "ch.ct600.refusal-loss-differs-from-book",
      "The computation's trading loss {computed} disagrees with the book's trading loss arising {book}",
      values,
    ),
  "no-tax-data": (values) => siteText("ch.ct600.refusal-no-tax-data", "No tax data is held for the financial year {year}", values),
  "own-tax-differs": (values) =>
    siteText("ch.ct600.refusal-own-tax-differs", "The return's Corporation Tax {worked} disagrees with your own working's {own}", values),
  "income-tax-above-charge": (values) =>
    siteText(
      "ch.ct600.refusal-income-tax-above-charge",
      "Income Tax deducted {deducted} is more than the Corporation Tax charged {charged}; the repayment boxes (bank details, 920 onward) are not filed here",
      values,
    ),
  "tax-paid-above-charge": () =>
    siteText(
      "ch.ct600.refusal-tax-paid-above-charge",
      "More tax was paid than the return charges; the repayment boxes (bank details, 920 onward) are not filed here",
    ),
  "period-not-dates": () => siteText("ch.ct600.refusal-period-not-dates", "The period start and end must be dates (YYYY-MM-DD)"),
  "period-ends-before-start": () => siteText("ch.ct600.refusal-period-ends-before-start", "The period cannot end before it starts"),
  "period-over-18-months": () =>
    siteText("ch.ct600.refusal-period-over-18-months", "A period of account can be 18 months at most (Companies Act 2006 s392)."),
};

// The values that are amounts of money. The others are days, years, a company's type and dates.
const AMOUNTS = new Set(
  "most claimed loss profits allowed unused carried left donations computed book worked own deducted charged".split(" "),
);

// The model gives an amount as a number or as its digits, and a date as YYYY-MM-DD.
function shownValue(name, value) {
  if (isIsoDate(value)) return longDateText(value);
  if (!AMOUNTS.has(name)) return value;
  const amount = Number(String(value).replaceAll(",", ""));
  const digits = Number.isInteger(amount) ? 0 : 2;
  const pounds = Math.abs(amount).toLocaleString("en-GB", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return `${amount < 0 ? "-" : ""}£${pounds}`;
}

/**
 * A refusal in the reader's language, with its amounts in pounds and its dates in words. The sentence of a problem with
 * no code stays as the model gives it.
 * @param {{message: string, code?: string, values?: object}} problem
 */
export function refusalText({ message, code, values = {} }) {
  if (!code) return message;
  return REFUSAL_WORDS[code](Object.fromEntries(Object.entries(values).map(([name, value]) => [name, shownValue(name, value)])));
}
