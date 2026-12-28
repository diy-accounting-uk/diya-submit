// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/services/filedAccountsComparison.test.js

import { describe, expect, test } from "vitest";
import { buildAccountsBody, buildSmallCompanyBody } from "@app/test-helpers/companiesHouseAccountsBodies.js";
import { buildAccountsIxbrl, extractAndValidateAccountsParameters } from "@app/functions/companies-house/companiesHouseAccountsPost.js";
import { compareFiledAccounts, isFilletedCopy } from "@app/services/filedAccountsComparison.js";
import { MICRO_PAGE_LINES, SMALL_PAGE_LINES } from "../../../web/public/lib/accounts-page-lines.js";

const PERIOD_END = "2025-12-31";

function documentOf(body, changes = {}) {
  const errors = [];
  const accounts = extractAndValidateAccountsParameters({ body: JSON.stringify(body) }, errors);
  expect(errors).toEqual([]);
  return buildAccountsIxbrl({ ...accounts, ...changes });
}
const micro = (change = () => {}, overrides = {}) => {
  const body = buildAccountsBody(overrides);
  change(body);
  return documentOf(body);
};
const small = (change = () => {}, overrides = {}, changes = {}) => {
  const body = buildSmallCompanyBody(overrides);
  change(body.smallCompany);
  return documentOf(body, changes);
};

describe("two accounts documents that Submit built", () => {
  test.each([
    ["micro-entity", micro],
    ["small company", small],
  ])("%s: with the same answers are the same", (_, build) => {
    expect(compareFiledAccounts(build(), build(), PERIOD_END)).toEqual({ comparison: "same" });
  });

  test("another version of Submit is no difference", () => {
    const older = micro().replace(/(VersionProductionSoftware"[^>]*>)[^<]*/, "$10.9.0");
    expect(older).not.toBe(micro());
    expect(compareFiledAccounts(older, micro(), PERIOD_END)).toEqual({ comparison: "same" });
  });

  test("a turnover that differs is named, with no word of the totals that follow it", () => {
    const sent = small((accounts) => {
      Object.assign(accounts.profitAndLoss.currentYear, {
        turnover: 21000,
        grossProfit: 16000,
        operatingProfit: 4000,
        profitBeforeTax: 4000,
        profit: 3400,
      });
    });
    expect(compareFiledAccounts(small(), sent, PERIOD_END)).toEqual({
      comparison: "different",
      figures: [{ line: "turnover", year: "this", filed: 20000, sent: 21000 }],
      hasOtherDifferences: false,
    });
  });

  test("last year's figure is named as last year's, with a minus figure as one", () => {
    const sent = micro((body) => {
      Object.assign(body.balanceSheet.priorYear, { calledUpShareCapital: 3000, profitAndLossAccount: -100 });
    });
    expect(compareFiledAccounts(micro(), sent, PERIOD_END)).toEqual({
      comparison: "different",
      figures: [
        { line: "calledUpShareCapital", year: "last", filed: 100, sent: 3000 },
        { line: "profitAndLossAccount", year: "last", filed: 2800, sent: -100 },
      ],
      hasOtherDifferences: false,
    });
  });

  test("a line that one of them does not state is null there", () => {
    const sent = small((accounts) => {
      Object.assign(accounts.balanceSheet.currentYear, { bankLoansOverdrafts: 250, otherCreditors: 50 });
    });
    const { figures } = compareFiledAccounts(small(), sent, PERIOD_END);
    expect(figures).toContainEqual({ line: "bankLoansOverdrafts", year: "this", filed: null, sent: 250 });
    expect(figures).toContainEqual({ line: "otherCreditors", year: "this", filed: 300, sent: 50 });
  });

  test.each([
    ["the director who signs", { director: { name: "Sam Director", dateApproved: "2026-01-15" } }],
    ["the day of approval", { director: { name: "Jo Director", dateApproved: "2026-01-16" } }],
    ["the average number of employees", { averageEmployees: 3 }],
    ["the registered office", { registeredOffice: { addressLine1: "2 Test Street", cityOrTown: "London", postalCode: "EC1A 1AA" } }],
    ["the language", { documentLanguage: "cy" }],
  ])("%s is another difference, and no figure", (_, overrides) => {
    expect(compareFiledAccounts(micro(), micro(undefined, overrides), PERIOD_END)).toEqual({
      comparison: "different",
      figures: [],
      hasOtherDifferences: true,
    });
  });

  test("a filleted copy is known, and is the same as the accounts filleted again", () => {
    const filleted = small(undefined, {}, { filleted: true });
    expect([isFilletedCopy(filleted), isFilletedCopy(small()), isFilletedCopy(micro())]).toEqual([true, false, false]);
    expect(compareFiledAccounts(filleted, small(undefined, {}, { filleted: true }), PERIOD_END)).toEqual({ comparison: "same" });
  });

  test.each([[undefined], [""], ["<html>No tagged figure</html>"]])("a receipt that holds %j holds too little to compare", (filed) => {
    expect(compareFiledAccounts(filed, micro(), PERIOD_END)).toEqual({ comparison: "unreadable" });
  });

  test("every line that a difference can name is a line of the accounts pages", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("app/services/filedAccountsComparison.js", "utf-8");
    const table = source.slice(source.indexOf("const LINE_OF_FACT"), source.indexOf("const WORKED_TOTALS"));
    const lines = Array.from(table.matchAll(/: "(\w+)",/g), ([, line]) => line);
    expect(lines.length).toBeGreaterThan(30);
    for (const line of lines) expect({ ...MICRO_PAGE_LINES, ...SMALL_PAGE_LINES }, line).toHaveProperty(line);
  });
});
