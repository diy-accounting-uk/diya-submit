// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { describe, test, expect, vi } from "vitest";

const mockAthenaSend = vi.fn();
vi.mock("@aws-sdk/client-athena", () => ({
  AthenaClient: class {
    send(...args) {
      return mockAthenaSend(...args);
    }
  },
  StartQueryExecutionCommand: class {
    constructor(input) {
      this.input = input;
    }
  },
  GetQueryExecutionCommand: class {
    constructor(input) {
      this.input = input;
    }
  },
  GetQueryResultsCommand: class {
    constructor(input) {
      this.input = input;
    }
  },
}));

import { buildPaidSubscribers } from "@app/functions/analytics/operatorSnapshotPublish.js";

function varchar(value) {
  return value === null ? {} : { VarCharValue: value };
}

function resultSetOfRows(header, rows) {
  return { Rows: [{ Data: header.map(varchar) }, ...rows.map((row) => ({ Data: row.map(varchar) }))] };
}
describe("buildPaidSubscribers", () => {
  const answerWith = (rows) =>
    mockAthenaSend.mockImplementation((command) => {
      switch (command.constructor.name) {
        case "StartQueryExecutionCommand":
          return Promise.resolve({ QueryExecutionId: "q" });
        case "GetQueryExecutionCommand":
          return Promise.resolve({ QueryExecution: { Status: { State: "SUCCEEDED" } } });
        default:
          return Promise.resolve({
            ResultSet: resultSetOfRows(["month", "source", "bundle_id", "subscribers", "mrr_gbp", "arr_gbp", "cash_gbp"], rows),
          });
      }
    });

  test("reads the latest month by channel and bundle and adds the totals", async () => {
    answerWith([
      ["2026-10-01", "google-ads", "resident-vat", "3", "27", "324", "108"],
      ["2026-10-01", "unknown", "resident-pro", "1", "19", "228", "0"],
    ]);

    const result = await buildPaidSubscribers({ workGroup: "wg", database: "db" });

    const sql = mockAthenaSend.mock.calls.find(([command]) => command.constructor.name === "StartQueryExecutionCommand")[0].input
      .QueryString;
    expect(sql).toContain("FROM   v_paid_subscribers_by_channel");
    expect(sql).toContain("SELECT max(month) FROM v_paid_subscribers_by_channel)");
    expect(result.month).toBe("2026-10-01");
    expect(result.rows[0]).toEqual({
      source: "google-ads",
      bundleId: "resident-vat",
      subscribers: 3,
      mrrGbp: 27,
      arrGbp: 324,
      cashGbp: 108,
    });
    expect(result.totals).toEqual({ subscribers: 4, mrrGbp: 46, arrGbp: 552, cashGbp: 108 });
  });

  test("a recurring figure that is not known stays unknown, in its row and in the total", async () => {
    answerWith([
      ["2026-10-01", "google-ads", "resident-vat", "3", "27", "324", "27"],
      ["2026-10-01", "unknown", "resident-pro", "1", null, null, "228"],
    ]);

    const result = await buildPaidSubscribers({ workGroup: "wg", database: "db" });

    expect(result.rows[1]).toMatchObject({ subscribers: 1, mrrGbp: null, arrGbp: null, cashGbp: 228 });
    expect(result.totals).toEqual({ subscribers: 4, mrrGbp: null, arrGbp: null, cashGbp: 255 });
  });
});
