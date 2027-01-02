// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/http-simulator/itsaHmrcDefinitions.test.js
// The simulator's Income Tax answers against HMRC's published definitions in reference/: every
// field HMRC requires is there, no field is there that HMRC does not define, and each has its type.

import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";
import { load } from "js-yaml";
import express from "express";
import request from "supertest";
import { apiEndpoint as calculations } from "@app/http-simulator/routes/itsa-calculations.js";
import { apiEndpoint as adjustableSummaries } from "@app/http-simulator/routes/itsa-bsas.js";
import { apiEndpoint as cumulative } from "@app/http-simulator/routes/itsa-self-employment-cumulative.js";
import { apiEndpoint as ukPropertyCumulative } from "@app/http-simulator/routes/itsa-uk-property-cumulative.js";
import { apiEndpoint as annual } from "@app/http-simulator/routes/itsa-self-employment-annual.js";
import { reset } from "@app/http-simulator/state/store.js";

const NINO = "AA123456A";
const BUSINESS = "XBIS00000000001";
const CALCULATION = "f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c";
const TAX_YEARS = ["2024-25", "2025-26", "2026-27"];

const definition = (name) => load(readFileSync(`reference/${name}.yaml`, "utf8"));

/** Whether a definition's title ("TY 2025-26", "For TY 2026-27 and after") covers a tax year. */
function covers(title, taxYear) {
  const start = Number(taxYear.slice(0, 4));
  const named = [...title.matchAll(/(\d{4})-\d{2}/g)].map((match) => Number(match[1]));
  if (/before ty/i.test(title)) return start < named[0];
  if (/before/i.test(title)) return start <= named[0];
  if (/onwards|after/i.test(title)) return start >= named[0];
  return start >= named[0] && start <= named.at(-1);
}

function resolved(root, schema) {
  if (!schema?.$ref) return schema;
  const target = schema.$ref
    .slice(2)
    .split("/")
    .reduce((node, key) => node[key.replaceAll("~1", "/")], root);
  return resolved(root, target);
}

const TYPE_CHECKS = {
  object: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
  array: Array.isArray,
  string: (value) => typeof value === "string",
  number: (value) => typeof value === "number",
  integer: Number.isInteger,
  boolean: (value) => typeof value === "boolean",
};

/** The differences between a value and HMRC's schema for it, one line each. */
function differences(root, schemaOrRef, value, path) {
  const schema = resolved(root, schemaOrRef);
  const found = (schema.allOf ?? []).flatMap((part) => differences(root, part, value, path));
  // HMRC's calculation definition gives the taxpayer's identifier both a text pattern and the type
  // object. Only text can meet a pattern, so the pattern decides.
  const type = schema.pattern ? "string" : schema.type;
  if (type && !TYPE_CHECKS[type](value)) return [...found, `${path} is not of type ${type}`];
  if (schema.enum && !schema.enum.includes(value)) found.push(`${path} is ${value}, not one of ${schema.enum.join(", ")}`);
  if (schema.properties && TYPE_CHECKS.object(value)) {
    for (const name of schema.required ?? []) if (!(name in value)) found.push(`${path}.${name} is missing`);
    for (const [name, held] of Object.entries(value)) {
      if (schema.properties[name]) found.push(...differences(root, schema.properties[name], held, `${path}.${name}`));
      else found.push(`${path}.${name} is not in the definition`);
    }
  }
  if (schema.items && Array.isArray(value)) {
    value.forEach((entry, index) => found.push(...differences(root, schema.items, entry, `${path}[${index}]`)));
  }
  return found;
}

function answerDifferences(root, path, taxYear, body) {
  const { schema } = root.paths[path].get.responses["200"].content["application/json"];
  const byYear = resolved(root, schema);
  const alternatives = byYear.anyOf ?? byYear.oneOf;
  const forYear = alternatives ? alternatives.map((each) => resolved(root, each)).find((each) => covers(each.title, taxYear)) : byYear;
  return differences(root, forYear, body, "answer");
}

let app;
beforeAll(() => {
  app = express();
  app.use(express.json());
  for (const register of [calculations, adjustableSummaries, cumulative, ukPropertyCumulative, annual]) register(app);
});
beforeEach(() => reset());

describe("a tax calculation has the shape HMRC defines for its tax year", () => {
  const PATH = "/individuals/calculations/{nino}/self-assessment/{taxYear}/{calculationId}";
  const root = definition("hmrc-mtd-individual-calculations-api-8.0");

  async function calculated(taxYear, calculationType, scenario) {
    const base = `/individuals/calculations/${NINO}/self-assessment/${taxYear}`;
    const headers = scenario ? { "Gov-Test-Scenario": scenario } : {};
    const triggered = await request(app).post(`${base}/trigger/${calculationType}`).set(headers).expect(202);
    return (await request(app).get(`${base}/${triggered.body.calculationId}`).set(headers).expect(200)).body;
  }

  const SCENARIOS = [
    undefined,
    "UK_SE_SAVINGS_EXAMPLE",
    "UK_SE_GIFTAID_EXAMPLE",
    "SCOT_SE_DIVIDENDS_EXAMPLE",
    "ERROR_MESSAGES_EXIST",
    "DYNAMIC",
    "SUBMIT_ADD_ONS_CALCULATION",
  ];

  test.each(TAX_YEARS.flatMap((taxYear) => SCENARIOS.map((scenario) => [taxYear, scenario])))(
    "%s, scenario %s",
    async (taxYear, scenario) => {
      for (const calculationType of ["in-year", "intent-to-finalise"]) {
        const body = await calculated(taxYear, calculationType, scenario);
        expect(answerDifferences(root, PATH, taxYear, body).join("\n")).toBe("");
        expect(body.inputs.incomeSources.businessIncomeSources).toHaveLength(1);
      }
    },
  );

  test.each(TAX_YEARS)("%s, worked from held figures with pence", async (taxYear) => {
    const business = `/individuals/business/self-employment/${NINO}/${BUSINESS}`;
    await request(app)
      .put(`${business}/cumulative/${taxYear}`)
      .send({ periodIncome: { turnover: 60000.55 }, periodExpenses: { costOfGoods: 4000.37 } })
      .expect(204);
    await request(app)
      .put(`${business}/annual/${taxYear}`)
      .send({ allowances: { annualInvestmentAllowance: 800.45 } })
      .expect(204);

    const body = await calculated(taxYear, "intent-to-finalise");

    expect(answerDifferences(root, PATH, taxYear, body).join("\n")).toBe("");
    expect(body.calculation.businessProfitAndLoss[0].taxableProfit).toBe(55199);
  });

  test("before 2025-26 a flag, and from 2025-26 the calculation type, says that a declaration is to follow", async () => {
    expect((await calculated("2024-25", "intent-to-finalise")).metadata).toMatchObject({
      calculationType: "in-year",
      intentToSubmitFinalDeclaration: true,
    });
    const { metadata } = await calculated("2025-26", "intent-to-finalise");
    expect(metadata.calculationType).toBe("intent-to-finalise");
    expect(metadata).not.toHaveProperty("intentToSubmitFinalDeclaration");
  });
});

describe("the list of a year's calculations has the shape HMRC defines for its tax year", () => {
  const PATH = "/individuals/calculations/{nino}/self-assessment/{taxYear}";
  const root = definition("hmrc-mtd-individual-calculations-api-8.0");
  const list = (taxYear, scenario) =>
    request(app)
      .get(`/individuals/calculations/${NINO}/self-assessment/${taxYear}`)
      .set(scenario ? { "Gov-Test-Scenario": scenario } : {});

  test.each(["2022-23", ...TAX_YEARS])("%s", async (taxYear) => {
    const { body } = await list(taxYear).expect(200);
    expect(answerDifferences(root, PATH, taxYear, body).join("\n")).toBe("");
    expect(body.calculations.map(({ calculationType }) => calculationType)).toEqual(["final-declaration", "in-year"]);
  });

  test("a year with no calculation is not found, and a scenario of the retrieve endpoint is refused", async () => {
    expect((await list("2025-26", "NOT_FOUND")).status).toBe(404);
    expect((await list("2025-26", "UK_SE_GIFTAID_EXAMPLE")).body.code).toBe("RULE_INCORRECT_GOV_TEST_SCENARIO");
  });
});

describe("an adjustable summary has the shape HMRC defines for its tax year", () => {
  const root = definition("hmrc-mtd-business-source-adjustable-summary-api-7.0");
  const SCENARIOS = {
    "self-employment": ["SELF_EMPLOYMENT_PROFIT", "SELF_EMPLOYMENT_LOSS", "SELF_EMPLOYMENT_CONSOLIDATED", "TRADING_ALLOWANCE"],
    "uk-property": ["UK_PROPERTY_PROFIT", "UK_PROPERTY_LOSS", "UK_PROPERTY_CONSOLIDATED", "UK_PROPERTY_ALLOWANCE"],
    "foreign-property": ["FOREIGN_PROPERTY_PROFIT", "FOREIGN_PROPERTY_LOSS", "FOREIGN_PROPERTY_CONSOLIDATED", "FOREIGN_PROPERTY_ALLOWANCE"],
  };
  const cases = TAX_YEARS.flatMap((taxYear) =>
    Object.entries(SCENARIOS).flatMap(([type, scenarios]) => scenarios.map((scenario) => [taxYear, scenario, type])),
  );

  test.each(cases)("%s, scenario %s", async (taxYear, scenario, type) => {
    const base = "/individuals/self-assessment/adjustable-summary";
    const { body } = await request(app)
      .get(`${base}/${NINO}/${type}/${CALCULATION}/${taxYear}`)
      .set("Gov-Test-Scenario", scenario)
      .expect(200);
    expect(answerDifferences(root, `${base}/{nino}/${type}/{calculationId}/{taxYear}`, taxYear, body).join("\n")).toBe("");
  });
});

describe("a running total says which part of the tax year it covers", () => {
  const FIRST_QUARTER = { start: "2026-04-06", end: "2026-07-05" };

  test.each([undefined, "CONSOLIDATED_EXPENSES"])("self-employment, scenario %s", async (scenario) => {
    const { body } = await request(app)
      .get(`/individuals/business/self-employment/${NINO}/${BUSINESS}/cumulative/2026-27`)
      .set(scenario ? { "Gov-Test-Scenario": scenario } : {})
      .expect(200);
    expect(body.periodDates).toEqual({ periodStartDate: FIRST_QUARTER.start, periodEndDate: FIRST_QUARTER.end });
  });

  test.each(["UK_PROPERTY_FULL_EXPENSES", "UK_PROPERTY_CONSOLIDATED"])("UK property, scenario %s", async (scenario) => {
    const { body } = await request(app)
      .get(`/individuals/business/property/uk/${NINO}/XPIS00000000001/cumulative/2026-27`)
      .set("Gov-Test-Scenario", scenario)
      .expect(200);
    expect(body).toMatchObject({ fromDate: FIRST_QUARTER.start, toDate: FIRST_QUARTER.end, submittedOn: expect.any(String) });
  });
});
