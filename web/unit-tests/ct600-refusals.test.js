// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/ct600-refusals.test.js
// Each refusal of the Company Tax Return's figures has a code, and the page says the sentence that the API answers with.

import { readFileSync } from "node:fs";
import { describe, test, expect } from "vitest";
import * as espree from "espree";
import { deriveCt600FromFigures } from "@app/services/ct600Figures.js";
import { REFUSAL_WORDS, refusalText } from "../public/lib/ct600-refusals.js";

const REFUSING_CALLS = ["Ct600RefusedError", "refuseLoss"];
// The sentence of an unanswered question names the API's field, and the page names the question.
const WORDED_FOR_THE_FORM = [
  "loss-since-april-2017-needed",
  "loss-brought-forward-outside-uk-needed",
  "previous-period-trade-needed",
  "previous-period-trade-in-uk-needed",
];

function walk(node, visit) {
  if (!node || typeof node.type !== "string") return;
  visit(node);
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit));
    else if (value && typeof value.type === "string") walk(value, visit);
  }
}

const propertyOf = (object, name) => object?.properties?.find(({ key }) => key.name === name)?.value;

// Each call that refuses with a sentence of its own: the code, the sentence with a value's name in place of each expression, and
// whether each expression in the sentence is the value given for it.
function refusalsIn(file) {
  const source = readFileSync(file, "utf8");
  const textOf = (node) => source.slice(...node.range);
  const found = [];
  walk(espree.parse(source, { ecmaVersion: "latest", sourceType: "module", range: true }), (node) => {
    const isProblem = node.callee?.name === "problem" && node.arguments[2]?.value === true;
    if (!isProblem && !REFUSING_CALLS.includes(node.callee?.name)) return;
    const sentence = node.arguments[isProblem ? 1 : 0];
    if (!["Literal", "TemplateLiteral"].includes(sentence.type)) return;
    const words = node.arguments.at(-1);
    const values = propertyOf(words, "values")?.properties ?? [];
    const expressions = sentence.expressions ?? [];
    found.push({
      code: propertyOf(words, "code")?.value,
      line: textOf(sentence),
      sentence:
        sentence.type === "Literal"
          ? sentence.value
          : sentence.quasis.map(({ value }, index) => value.cooked + (values[index] ? `{${values[index].key.name}}` : "")).join(""),
      names: values.map(({ key }) => key.name),
      saysItsValues:
        expressions.length === values.length && expressions.every((node_, index) => textOf(node_) === textOf(values[index].value)),
    });
  });
  return found;
}

const refusals = ["app/services/ct600Figures.js", "app/services/ct600LongPeriod.js"].flatMap(refusalsIn);

describe("the refusals of the Company Tax Return's figures", () => {
  test("each has a code of its own that the page words, and the page words no other", () => {
    expect(refusals.length).toBeGreaterThan(40);
    expect(refusals.filter(({ code }) => !code).map(({ line }) => line)).toEqual([]);
    const codes = refusals.map(({ code }) => code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(Object.keys(REFUSAL_WORDS).sort()).toEqual(codes.sort());
  });

  test.each(refusals.map((refusal) => [refusal.code, refusal]))("%s: the page's English is the sentence of the API", (code, refusal) => {
    expect(refusal.saysItsValues, refusal.line).toBe(true);
    for (const name of refusal.names) expect(name, "a name that siteText fills").toMatch(/^[a-z]+$/);
    if (WORDED_FOR_THE_FORM.includes(code)) return;
    const named = Object.fromEntries(refusal.names.map((name) => [name, `{${name}}`]));
    expect(REFUSAL_WORDS[code](named)).toBe(refusal.sentence);
  });

  test("a refused return carries the code and the values, and the page fills them in as pounds", () => {
    const figures = {
      companyName: "Example Ltd",
      companyNumber: "00000007",
      utr: "8596148860",
      periodStart: "2025-04-01",
      periodEnd: "2026-03-31",
      profitAndLoss: { current: { turnover: 1000, costOfSales: 0, administrativeExpenses: 51000, profitBeforeTax: -50000 } },
      lossAgainstTotalProfits: 60000,
      declarantName: "Alex Example",
      declarantStatus: "Director",
    };
    let refusal;
    try {
      deriveCt600FromFigures(figures, {});
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toMatchObject({ code: "loss-claim-above-loss", values: { claimed: 60000, loss: 50000 } });
    expect(refusal.message).toContain("60000 is more than the trading loss of the period 50000");
    expect(refusalText(refusal)).toBe(
      "The loss set against this period's total profits £60,000 is more than the trading loss of the period £50,000",
    );
  });

  test.each([
    [
      "pence only when there are any",
      "own-tax-differs",
      { worked: "7600.00", own: "7700.50" },
      "£7,600 disagrees with your own working's £7,700.50",
    ],
    [
      "a loss below zero",
      "profit-differs-from-book",
      { computed: -1200, book: 900 },
      "profit -£1,200 disagrees with the working sheet's £900",
    ],
    [
      "digits that have their commas",
      "annual-investment-allowance",
      { days: 365, most: "1,000,000" },
      "365-day period can be £1,000,000 at most",
    ],
    ["a day in words", "previous-period-start-early", { earliest: "2024-04-01" }, "cannot start before 1 April 2024, because"],
    ["a year as a year", "no-tax-data", { year: 2031 }, "the financial year 2031"],
  ])("a refusal shows %s", (_what, code, values, words) => {
    expect(refusalText({ message: "", code, values })).toContain(words);
  });

  test("each value of a refusal is an amount, a day, a year, a number of days or a company's type", () => {
    const names = new Set(refusals.flatMap((refusal) => refusal.names));
    const shown = [...names].filter((name) =>
      /£/.test(refusalText({ code: refusals.find((r) => r.names.includes(name)).code, values: { [name]: 1 } })),
    );
    expect([...names].filter((name) => !shown.includes(name)).sort()).toEqual(
      ["date", "days", "due", "earliest", "end", "from", "start", "to", "type", "year"].sort(),
    );
  });

  test("the sentence of a problem with no code stays", () => {
    expect(refusalText({ message: "The UTR must be 10 digits" })).toBe("The UTR must be 10 digits");
  });
});
