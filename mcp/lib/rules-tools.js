// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// rules-tools.js -- look_up_rule answers HMRC and Companies House rules and rates with the gov.uk
// words, link and date they were read, from rules-data.json (scripts/build-rules-data.mjs builds it
// from the rates page's and the MTD calendar's facts). The derivation tools add the links of the
// rules and rates they used through withRuleSources.

import { readFileSync } from "node:fs";

const RULES = JSON.parse(readFileSync(new URL("./rules-data.json", import.meta.url), "utf8")).rules;
const RULES_BY_ID = new Map(RULES.map((rule) => [rule.id, rule]));

export const RULE_GUIDANCE =
  "Give the rule as its source states it, with the quote and the link. This is the rule, not advice on " +
  "anyone's own case: for that, send the person to HMRC or Companies House.";

const QUOTE_ATTRIBUTION =
  "Contains public sector information licensed under the Open Government Licence v3.0: " +
  "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/";

/**
 * The attribution that the licence of GOV.UK and legislation.gov.uk text asks for, as the field an answer
 * spreads in once when it holds a quotation, and nothing when it holds none.
 * @param {boolean} holdsQuotation
 * @returns {{attribution?: string}}
 */
export const quoteAttribution = (holdsQuotation) => (holdsQuotation ? { attribution: QUOTE_ATTRIBUTION } : {});

const plainWords = (text) =>
  (text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9£%]+/g, " ")
    .trim();
const SOURCE_QUOTES = [...new Set(RULES.flatMap((rule) => rule.sources.map((source) => plainWords(source.quote))))].filter(Boolean);

/** True when the text holds the words of a source, whatever its punctuation and spacing. */
export function holdsSourceQuote(text) {
  const words = ` ${plainWords(text)} `;
  return SOURCE_QUOTES.some((quote) => words.includes(` ${quote} `));
}

const NO_MATCH_GUIDANCE =
  "No rule or rate this connector holds matches the words. Say so, and send the person to gov.uk, HMRC or " +
  "Companies House; do not give a figure from memory.";

const MOST_MATCHES = 8;
// The words of a question that name no subject.
const IGNORED_WORDS = new Set(
  (
    "a about after all am an and any are as at be before by can do does for from get go goes had has have how i if in is it its me much " +
    "must my need of on or our should that the their there they this through to up us we what when where which who why will with you your"
  ).split(" "),
);
// The part of a question's subject words that a rule holds before it is an answer.
const LEAST_SHARE = 0.6;

function singular(word) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  return word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word;
}

const wordsOf = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9£%.]+/g, " ")
    .split(" ")
    .map((word) => word.replace(/\.$/, ""))
    .filter((word) => word && !IGNORED_WORDS.has(word))
    .map(singular);

// "pay", "paying" and "payment" are one word to a title. They are three to a rule's text, which speaks of more than the
// rule's subject.
const stemOf = (word) => word.replace(/^(.{3,}?)(?:ment|ing|ion|ed)$/, "$1");

const SEARCHED_RULES = RULES.map((rule, order) => {
  const titles = wordsOf(
    [rule.id.replace(/-/g, " "), rule.title, rule.period ?? "", ...rule.sources.map((source) => source.title)].join(" "),
  );
  return {
    rule,
    order,
    words: new Set([...titles, ...(typeof rule.value === "string" ? wordsOf(rule.value) : [])]),
    titleStems: new Set(titles.map(stemOf)),
    ownTitleStems: new Set(wordsOf(rule.title).map(stemOf)),
  };
});

const rulesWith = new Map();
for (const { words } of SEARCHED_RULES) for (const word of words) rulesWith.set(word, (rulesWith.get(word) ?? 0) + 1);
// A word that most rules hold ranks a match but never makes one.
const isCommon = (word) => (rulesWith.get(word) ?? 0) > RULES.length / 2;
// The fewer rules hold a word, the more it says about which one is meant.
const weightOf = (words) => words.reduce((sum, word) => sum + Math.log(1 + RULES.length / (rulesWith.get(word) ?? 1)), 0);

const answerOf = ({ id, title, period, date, value, display, sources }) => ({
  id,
  title,
  ...(period ? { period } : {}),
  ...(date ? { date } : {}),
  value,
  display,
  sources,
});

/**
 * The rules and rates whose fact id is the query, or that hold most of its words other than the common ones: first those
 * that hold them in their id, title, period or source titles, then those that need their text for it, each best first.
 * @param {string} query
 * @returns {Array<object>}
 */
export function findRules(query) {
  const exact = RULES_BY_ID.get(query.trim().toLowerCase());
  if (exact) return [exact];
  const asked = [...new Set(wordsOf(query))];
  const telling = asked.filter((word) => !isCommon(word));
  if (telling.length === 0) return [];
  const needed = Math.ceil(telling.length * LEAST_SHARE);
  return SEARCHED_RULES.map(({ rule, order, words, titleStems, ownTitleStems }) => {
    const inTitles = telling.filter((word) => titleStems.has(stemOf(word)));
    const held = telling.filter((word) => words.has(word));
    return {
      rule,
      order,
      isByTitle: inTitles.length >= needed,
      isByText: held.length >= needed,
      weight: weightOf(inTitles) + weightOf(held),
      all: asked.filter((word) => titleStems.has(stemOf(word))).length,
      shareOfTitle: telling.filter((word) => ownTitleStems.has(stemOf(word))).length / ownTitleStems.size,
    };
  })
    .filter(({ isByTitle, isByText }) => isByTitle || isByText)
    .sort(
      (a, b) => b.isByTitle - a.isByTitle || b.weight - a.weight || b.all - a.all || b.shareOfTitle - a.shareOfTitle || a.order - b.order,
    )
    .slice(0, MOST_MATCHES)
    .map(({ rule }) => rule);
}

/**
 * The look_up_rule tool.
 * @param {Object} _session
 * @param {{query: string}} params
 */
export function lookUpRule(_session, { query } = {}) {
  if (!query || !query.trim()) throw new Error("query is required: a fact id or the words of a rule or rate");
  const matches = findRules(query).map(answerOf);
  const quotes = matches.some((match) => match.sources.some((source) => source.quote));
  return {
    query,
    matches,
    ...quoteAttribution(quotes),
    guidance: matches.length ? RULE_GUIDANCE : NO_MATCH_GUIDANCE,
  };
}

/**
 * The source link of each named rule or rate: its title, the figure or words, and the first gov.uk page
 * that states it. Throws for an id the rules data does not hold.
 * @param {string[]} factIds
 * @returns {Array<{id: string, title: string, display: string, source: string, url: string, retrieved: string}>}
 */
export function ruleSources(factIds) {
  return [...new Set(factIds)].map((id) => {
    const rule = RULES_BY_ID.get(id);
    if (!rule) throw new Error(`No rule ${id} in the rules data`);
    const [first] = rule.sources;
    return { id, title: rule.title, display: rule.display, source: first.title, url: first.url, retrieved: first.retrieved };
  });
}

/** True when the rules data holds the fact. */
export const hasRule = (id) => RULES_BY_ID.has(id);

// The tax year (6 April to 5 April) a date falls in, as the rates page names it: "2026-27".
function taxYearOf(isoDate) {
  const year = Number(isoDate.slice(0, 4));
  const start = isoDate.slice(5) >= "04-06" ? year : year - 1;
  return `${start}-${String(start + 1).slice(2)}`;
}

// The financial years (1 April to 31 March) a period touches, as the rates page names them: "fy2025".
function financialYearsOf(periodStart, periodEnd) {
  const yearOf = (isoDate) => Number(isoDate.slice(0, 4)) - (isoDate.slice(5) < "04-01" ? 1 : 0);
  const years = [];
  for (let year = yearOf(periodStart ?? periodEnd); year <= yearOf(periodEnd); year++) years.push(`fy${year}`);
  return years;
}

function periodOf(answer) {
  const period = answer.period ?? answer.accountingPeriod ?? answer;
  return { start: period.periodStart ?? period.start, end: period.periodEnd ?? period.end };
}

const held = (ids) => ids.filter(hasRule);

// The rules and rates each derivation's figures rest on, for the period its answer covers. A rate
// for a year the rates data does not hold yet is left out.
export const RULE_FACTS_BY_TOOL = {
  derive_vat_return: (answer) => {
    const { end } = periodOf(answer);
    const year = end ? taxYearOf(end) : null;
    return [...(year ? held([`vat-standard-rate-${year}`, `vat-reduced-rate-${year}`]) : []), "vat-mtd-all-registered-2022-04"];
  },
  derive_micro_entity_accounts: () => ["ch-accounts-9-months"],
  derive_small_company_accounts: () => ["ch-accounts-9-months"],
  derive_company_tax_return: (answer) => {
    const { start, end } = periodOf(answer);
    const years = end ? financialYearsOf(start, end) : [];
    const rates = [
      "corporation-tax-main-rate",
      "corporation-tax-small-profits-rate",
      "corporation-tax-lower-limit",
      "corporation-tax-upper-limit",
      "corporation-tax-marginal-relief-fraction",
      "capital-allowances-company-aia-limit",
      "capital-allowances-company-main-rate",
    ];
    return [...held(years.flatMap((year) => rates.map((rate) => `${rate}-${year}`))), "ct600-12-months", "ct-payment-9-months-1-day"];
  },
};

/**
 * A derivation handler whose answer also carries ruleSources, the link of each rule or rate it used.
 * @param {string} toolName - a key of RULE_FACTS_BY_TOOL
 * @param {Function} handler
 * @returns {Function}
 */
export function withRuleSources(toolName, handler) {
  const factsFor = RULE_FACTS_BY_TOOL[toolName];
  return async (session, params) => {
    const answer = await handler(session, params);
    return { ...answer, ruleSources: ruleSources(factsFor(answer)) };
  };
}
