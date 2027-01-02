// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// rules-tools.test.js -- look_up_rule's rules data agrees with the tax-sources files and the rate and
// calendar builders, its search finds a rule by its words or id, and a derivation answers the links of
// the rules it used wherever look_up_rule is offered beside it.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createSession, openBook } from "../lib/book-tools.js";
import { HOSTED_OVERRIDES, hostedToolNames } from "../lib/hosted-tools.js";
import { handleMcpRequest } from "../lib/http.js";
import { findRules, holdsSourceQuote, lookUpRule, ruleSources } from "../lib/rules-tools.js";
import { buildRulesData, renderRulesData } from "../../scripts/build-rules-data.mjs";
import { loadSources } from "../../scripts/tax-sources.mjs";
import { RATES_FACT_IDS } from "../../scripts/rates-fact-ids.mjs";
import { allFactIds } from "../../scripts/build-mtd-calendar.mjs";
import { SOURCED_RULE_FACTS } from "../../scripts/rules-facts.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = resolve(HERE, "fixtures");
const RULES_DATA = JSON.parse(readFileSync(join(HERE, "..", "lib", "rules-data.json"), "utf8"));

describe("the rules data", () => {
  it("is the committed render of the tax-sources files and the two builders' facts", async () => {
    expect(readFileSync(join(HERE, "..", "lib", "rules-data.json"), "utf8")).toBe(await renderRulesData());
  });

  it("holds every rates page and calendar fact, each with a value and a gov.uk source of its own", () => {
    const sources = loadSources();
    expect(RULES_DATA.rules.map((rule) => rule.id).sort()).toEqual(
      [...RATES_FACT_IDS, ...allFactIds(), ...SOURCED_RULE_FACTS.map((fact) => fact.id)].sort(),
    );
    for (const rule of RULES_DATA.rules) {
      expect(rule.value, rule.id).not.toBeUndefined();
      expect(rule.display, rule.id).toBeTruthy();
      expect(rule.sources.length, rule.id).toBeGreaterThan(0);
      for (const source of rule.sources) {
        const file = sources.find((candidate) => candidate.url === source.url && candidate.quote === source.quote);
        expect(file?.facts, rule.id).toContain(rule.id);
        expect(source.url, rule.id).toMatch(/^https:\/\/www\.(legislation\.)?gov\.uk\//);
        expect(source.retrieved, rule.id).toBe(file.retrieved);
      }
    }
  });

  it("answers every fact that a tax-sources file lists", () => {
    const answered = new Set(RULES_DATA.rules.map((rule) => rule.id));
    const cited = [...new Set(loadSources().flatMap((source) => source.facts))];
    expect(cited.filter((fact) => !answered.has(fact))).toEqual([]);
  });

  it("refuses to build when a source lists a fact that has no value", () => {
    const sources = loadSources().map((source, index) =>
      index === 0 ? { ...source, facts: [...source.facts, "vat-unknown-fact"] } : source,
    );
    expect(() => buildRulesData(sources)).toThrow("No value for the facts vat-unknown-fact");
  });

  it("refuses to build a fact that no source lists", () => {
    const sources = loadSources().map((source) => ({ ...source, facts: source.facts.filter((fact) => fact !== "ct600-12-months") }));
    expect(() => buildRulesData(sources)).toThrow("No source lists the fact ct600-12-months");
  });
});

const ASKED_ON = "2026-12-10";

describe("look_up_rule", () => {
  it("finds a rate by its words, in every year the rates data holds", () => {
    expect(findRules("annual investment allowance", ASKED_ON).map((rule) => rule.id)).toEqual([
      "capital-allowances-aia-limit-2026-27",
      "capital-allowances-aia-limit-2025-26",
      "capital-allowances-company-aia-limit-fy2026",
      "capital-allowances-company-aia-limit-fy2025",
    ]);
  });

  it("finds a deadline by its words and answers its words, quote, link and date read", () => {
    const { matches, guidance } = lookUpRule({}, { query: "accounts due 9 months" });
    expect(matches[0].id).toBe("ch-accounts-9-months");
    expect(matches[0].display).toContain("9 months after the end of the company's financial year");
    expect(matches[0].sources[0]).toEqual(
      expect.objectContaining({
        url: "https://www.gov.uk/prepare-file-annual-accounts-for-limited-company",
        quote: expect.stringContaining("9 months"),
        retrieved: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }),
    );
    expect(guidance).toContain("send the person to HMRC or Companies House");
  });

  it("answers the section 455 rate of a loan made from 6 April 2026, with its gov.uk source", () => {
    const [match] = lookUpRule({}, { query: "ct-s455-rate-2026-04" }).matches;
    expect(match).toEqual(expect.objectContaining({ id: "ct-s455-rate-2026-04", value: 0.3575, display: "35.75%" }));
    expect(match.sources[0]).toEqual(
      expect.objectContaining({
        url: "https://www.gov.uk/hmrc-internal-manuals/company-taxation-manual/ctm61505",
        quote: expect.stringContaining("from 6 April 2026 35.75 per cent"),
      }),
    );
  });

  it("answers one rule for its fact id, with the figure the rates page shows", () => {
    const [match] = lookUpRule({}, { query: "corporation-tax-main-rate-fy2026" }).matches;
    expect(match).toEqual(
      expect.objectContaining({ id: "corporation-tax-main-rate-fy2026", value: 0.25, display: "25%", period: "financial year 2026" }),
    );
  });

  it("names the licence of the words it quotes once, however many rules match, and not in an answer with no quotation", () => {
    const attribution =
      "Contains public sector information licensed under the Open Government Licence v3.0: https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/";
    for (const query of ["accounts due 9 months", "annual investment allowance"]) {
      const answer = lookUpRule({}, { query });
      expect(answer.matches.some((match) => match.sources.some((source) => source.quote))).toBe(true);
      expect(answer.attribution).toBe(attribution);
      expect(JSON.stringify(answer).split("Open Government Licence")).toHaveLength(2);
    }
    expect(lookUpRule({}, { query: "inheritance tax nil rate band" })).not.toHaveProperty("attribution");
  });

  it("knows a source's words in a longer text, whatever the punctuation and spacing, and no other text", () => {
    expect(
      holdsSourceQuote(
        "Accounts. File annual accounts  with Companies House 9 months after your company's financial year ends . Source: GOV.UK",
      ),
    ).toBe(true);
    expect(holdsSourceQuote("File the accounts within 9 months.")).toBe(false);
    expect(holdsSourceQuote(undefined)).toBe(false);
  });

  it("answers the exemptions from Making Tax Digital for Income Tax with HMRC's words on each new one", () => {
    const [match] = lookUpRule({}, { query: "Making Tax Digital exemption for a foster carer" }).matches;
    expect(match.id).toBe("itsa-mtd-exemptions");
    for (const words of ["qualifying care relief", "foreign entertainer or sportsperson", "non-UK resident in the 2026 to 2027 tax year"]) {
      expect(match.value).toContain(words);
      expect(match.sources[0].quote).toContain(words);
    }
  });

  it.each([
    ["foster carer", "itsa-mtd-exemptions"],
    ["exempt", "itsa-mtd-exemptions"],
    ["digitally excluded", "itsa-mtd-exemptions"],
    ["I go through bankruptcy, am I exempt from MTD?", "itsa-mtd-exemptions"],
    ["do landlords have to use making tax digital", "itsa-mtd-over-50k-2026-04"],
    ["quarterly update deadline", "itsa-quarterly-update-deadlines"],
    ["when is self assessment due", "sa-balancing-payment"],
    ["payments on account", "sa-payments-on-account"],
    ["what is the personal allowance", "income-tax-personal-allowance-2026-27"],
    ["mileage rate for my car", "mileage-car-first-10000-2026-27"],
    ["late VAT return penalty", "vat-penalty-200"],
    ["when do I pay my VAT", "vat-payment-same-deadline"],
    ["VAT registration threshold", "vat-registration-threshold-2026-27"],
    ["national insurance for self employed", "ni-class4-main-rate-2026-27"],
    ["CIS deduction rate", "cis-deduction-registered-2026-27"],
    ["corporation tax small profits", "corporation-tax-small-profits-rate-fy2026"],
    ["loan to a director", "ct-s455-rate-2026-04"],
    ["director's loan", "ct-s455-rate-2026-04"],
    ["when are company accounts due", "ch-accounts-9-months"],
    ["confirmation statement deadline", "ch-confirmation-statement-12-months"],
  ])("answers a person's question with the rule it is about first: %s", (query, id) => {
    expect(findRules(query, ASKED_ON)[0]?.id).toBe(id);
  });

  it.each([
    "student loan repayment",
    "capital gains tax allowance",
    "stamp duty on a house",
    "holiday pay",
    "company car tax",
    "tax",
    "what is it",
  ])("answers no rule on a subject that it holds none about: %s", (query) => {
    expect(findRules(query)).toEqual([]);
  });

  it("puts each rule that a title finds before one that its text finds", () => {
    const ids = findRules("when is self assessment due").map((rule) => rule.id);
    expect(ids).toEqual(["sa-balancing-payment", "sa-payments-on-account", "itsa-mtd-exemptions"]);
  });

  const yearsFound = (query, day) =>
    findRules(query, day)
      .filter(({ title }) => title === "Income tax: Personal Allowance")
      .map(({ period }) => period);

  it.each([
    ["the year that holds, then the earlier one", "2027-04-05", ["tax year 2026-27", "tax year 2025-26"]],
    ["the year that holds, then the next one", "2026-04-05", ["tax year 2025-26", "tax year 2026-27"]],
    ["the earlier years, newest first, when none holds", "2028-01-10", ["tax year 2026-27", "tax year 2025-26"]],
    ["the next years, nearest first, when none holds", "2024-01-10", ["tax year 2025-26", "tax year 2026-27"]],
  ])("puts the years of one rate in order from the day of the question: %s", (_order, day, periods) => {
    expect(yearsFound("personal allowance", day)).toEqual(periods);
  });

  it("starts a financial year on 1 April, and a rate with no end on its first day", () => {
    const firstOf = (query, day) => findRules(query, day)[0].id;
    expect(firstOf("corporation tax main rate", "2026-03-31")).toBe("corporation-tax-main-rate-fy2025");
    expect(firstOf("corporation tax main rate", "2026-04-01")).toBe("corporation-tax-main-rate-fy2026");
    expect(firstOf("loan to a director", "2026-04-05")).toBe("ct-s455-rate-2022-04");
    expect(firstOf("loan to a director", "2031-04-06")).toBe("ct-s455-rate-2026-04");
  });

  it.each([
    ["personal allowance 2025-26", "income-tax-personal-allowance-2025-26"],
    ["personal allowance 2025/26", "income-tax-personal-allowance-2025-26"],
    ["personal allowance 25/26", "income-tax-personal-allowance-2025-26"],
    ["personal allowance for 2025 to 2026", "income-tax-personal-allowance-2025-26"],
    ["personal allowance 2025", "income-tax-personal-allowance-2025-26"],
    ["FY2025 corporation tax main rate", "corporation-tax-main-rate-fy2025"],
    ["corporation tax main rate for the year to 31 March 2026", "corporation-tax-main-rate-fy2025"],
    ["loan to a director made in March 2026", "ct-s455-rate-2022-04"],
    ["loan to a director 2024", "ct-s455-rate-2022-04"],
    ["making tax digital 2027", "itsa-mtd-over-30k-2027-04"],
  ])("finds the year that a question names first, whatever the day: %s", (query, id) => {
    for (const day of ["2024-01-10", ASKED_ON, "2028-01-10"]) expect(findRules(query, day)[0]?.id, day).toBe(id);
  });

  it("takes an amount of money for no year", () => {
    expect(findRules("vat registration threshold £2025", ASKED_ON)[0].id).toBe("vat-registration-threshold-2026-27");
  });

  it("answers no match, and says not to give a figure from memory, for a rule it does not hold", () => {
    const answer = lookUpRule({}, { query: "inheritance tax nil rate band" });
    expect(answer.matches).toEqual([]);
    expect(answer.guidance).toContain("do not give a figure from memory");
  });

  describe("with no day given", () => {
    afterEach(() => vi.useRealTimers());

    it("asks on the date in the UK, which in summer changes an hour before it does in UTC", () => {
      vi.useFakeTimers({ now: new Date("2026-04-05T22:30:00Z") });
      expect(lookUpRule({}, { query: "loan to a director" }).matches[0].id).toBe("ct-s455-rate-2022-04");
      vi.setSystemTime(new Date("2026-04-05T23:30:00Z"));
      expect(lookUpRule({}, { query: "loan to a director" }).matches[0].id).toBe("ct-s455-rate-2026-04");
    });
  });

  it("refuses an empty query", () => {
    expect(() => lookUpRule({}, { query: " " })).toThrow("query is required");
  });
});

async function callTool(toolNames, name, args = {}) {
  const session = createSession();
  await openBook(session, { path: join(FIXTURES, "precision-code-ltd-full") });
  const answer = await handleMcpRequest(
    new Request("https://submit.diyaccounting.co.uk/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", "accept": "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    }),
    { session, toolNames, overrides: HOSTED_OVERRIDES },
  ).then((response) => response.json());
  expect(answer.result.isError, JSON.stringify(answer.result)).toBeFalsy();
  return answer.result.structuredContent ?? JSON.parse(answer.result.content[0].text);
}

describe("a derivation's rule sources", () => {
  it("answers the Corporation Tax rates and deadlines of the period with their gov.uk links where look_up_rule is offered", async () => {
    const answer = await callTool(hostedToolNames("ci"), "derive_company_tax_return");
    const ids = answer.ruleSources.map((source) => source.id);
    expect(ids).toEqual(expect.arrayContaining(["ct600-12-months", "ct-payment-9-months-1-day"]));
    expect(ids.some((id) => id.startsWith("corporation-tax-marginal-relief-fraction-fy"))).toBe(true);
    for (const source of answer.ruleSources) {
      expect(source).toEqual(ruleSources([source.id])[0]);
      expect(source.url).toMatch(/^https:\/\/www\.(legislation\.)?gov\.uk\//);
    }
  });

  it("answers the accounts deadline beside the micro-entity accounts where look_up_rule is offered", async () => {
    const answer = await callTool(hostedToolNames("ci"), "derive_micro_entity_accounts");
    expect(answer.ruleSources.map((source) => source.id)).toEqual(["ch-accounts-9-months"]);
  });

  it("answers prod's derivations with their rule sources, since prod offers look_up_rule", async () => {
    expect(hostedToolNames("prod")).toContain("look_up_rule");
    const answer = await callTool(hostedToolNames("prod"), "derive_company_tax_return");
    expect(answer.ruleSources.length).toBeGreaterThan(0);
  });
});
