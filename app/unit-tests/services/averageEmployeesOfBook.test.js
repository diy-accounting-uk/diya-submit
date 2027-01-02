// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import path from "node:path";
import { describe, expect, test } from "vitest";
import { TYPED_WAGES_NAMES } from "@diy-accounting-uk/diya-gl/dist/app/lib/xlsx-exporter.js";
import { loadDiyaGlData } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-loader.js";
import { companyBookResults } from "@app/services/companyBookResults.js";
import { averageEmployeesOfBook, microEntityAccountsFromResults } from "@app/services/microEntityAccountsFromResults.js";
import { smallCompanyAccountsFromResults } from "@app/services/smallCompanyAccountsFromResults.js";

const totals = Object.values(TYPED_WAGES_NAMES).map((name) => ({ name }));
const person = { name: "Alex Example" };

describe("the average number of employees of a DIYA-GL book", () => {
  test.each([
    ["no employees table", undefined, undefined],
    ["an empty table, which says that there were none", [], 0],
    ["people", [person, { name: "Sam Example" }], 2],
    ["people and totals of wages", [person, ...totals], 1],
    ["totals of wages alone", totals, undefined],
  ])("%s", (_kind, employees, count) => expect(averageEmployeesOfBook({ employees })).toBe(count));

  test.each([
    ["micro-entity", microEntityAccountsFromResults],
    ["small company", smallCompanyAccountsFromResults],
  ])("the %s accounts give no number for a book of totals alone or with no table, and say why", async (_kind, accountsFrom) => {
    const { book, lines } = loadDiyaGlData(path.join(process.cwd(), "fixtures/diya-gl/precision-code-ltd"));
    const { results, scenario } = await companyBookResults(book, lines);
    for (const employees of [totals, undefined]) {
      const accounts = accountsFrom({ ...book, employees }, results, scenario, { requireDirectorsNote: false });
      expect(accounts.averageNumberOfEmployees).toBeUndefined();
      expect(accounts.notes.join(" ")).toContain("names no employee");
    }
    const none = accountsFrom({ ...book, employees: [] }, results, scenario, { requireDirectorsNote: false });
    expect(none.averageNumberOfEmployees).toBe(0);
  });
});
