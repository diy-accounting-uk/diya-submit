// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { describe, test, expect, vi, beforeEach } from "vitest";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { buildEventWithToken, makeIdToken, buildLambdaEvent } from "@app/test-helpers/eventBuilders.js";

const mockQueryLinesByReferrer = vi.fn();
vi.mock("@app/data/dynamoDbCommissionRepository.js", () => ({
  queryLinesByReferrer: (...args) => mockQueryLinesByReferrer(...args),
}));

vi.mock("@app/services/subHasher.js", () => ({
  initializeSalt: vi.fn().mockResolvedValue(undefined),
  hashSub: vi.fn((sub) => `hashed_${sub}`),
}));

import { ingestHandler, toCommissionTotals } from "@app/functions/account/commissionMineGet.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const validToken = makeIdToken("referrer-sub", { email: "referrer@example.com" });

const nothing = { held: { totalPence: 0, releases: [] }, payable: { totalPence: 0 }, paid: { totalPence: 0 } };

describe("commissionMineGet", () => {
  beforeEach(() => {
    mockQueryLinesByReferrer.mockReset();
    process.env.COMMISSIONS_DYNAMODB_TABLE_NAME = "test-commissions";
  });

  test("returns 403 without an authorization header", async () => {
    const result = await ingestHandler(buildLambdaEvent({ method: "GET", headers: {} }));
    expect(result.statusCode).toBe(403);
    expect(mockQueryLinesByReferrer).not.toHaveBeenCalled();
  });

  test("reads only the caller's own lines and returns totals", async () => {
    mockQueryLinesByReferrer.mockResolvedValue([{ form: "cash", state: "held", amountPence: 300, releaseAt: "2026-12-01T10:00:00.000Z" }]);
    const result = await ingestHandler(buildEventWithToken(validToken, null, { method: "GET" }));
    expect(result.statusCode).toBe(200);
    expect(mockQueryLinesByReferrer).toHaveBeenCalledWith("hashed_referrer-sub");
    const body = JSON.parse(result.body);
    expect(body).toEqual({
      currency: "gbp",
      credit: nothing,
      cash: { ...nothing, held: { totalPence: 300, releases: [{ releaseDate: "2026-12-01", amountPence: 300 }] } },
    });
  });

  test("returns a JSON 500 when the read fails", async () => {
    mockQueryLinesByReferrer.mockRejectedValue(new Error("boom"));
    const result = await ingestHandler(buildEventWithToken(validToken, null, { method: "GET" }));
    expect(result.statusCode).toBe(500);
    expect(() => JSON.parse(result.body)).not.toThrow();
  });
});

describe("toCommissionTotals", () => {
  test("groups held lines by release day, oldest first", () => {
    const totals = toCommissionTotals([
      { form: "credit", state: "held", amountPence: 100, releaseAt: "2026-12-05T01:00:00.000Z" },
      { form: "credit", state: "held", amountPence: 250, releaseAt: "2026-12-01T09:00:00.000Z" },
      { form: "credit", state: "held", amountPence: 50, releaseAt: "2026-12-01T23:00:00.000Z" },
    ]);
    expect(totals.credit.held).toEqual({
      totalPence: 400,
      releases: [
        { releaseDate: "2026-12-01", amountPence: 300 },
        { releaseDate: "2026-12-05", amountPence: 100 },
      ],
    });
  });

  test("a negative reversal line lowers payable and a reversed line counts nowhere", () => {
    const totals = toCommissionTotals([
      { form: "cash", state: "payable", amountPence: 500 },
      { form: "cash", state: "payable", amountPence: -200 },
      { form: "cash", state: "paid", amountPence: 900 },
      { form: "cash", state: "reversed", amountPence: 700 },
    ]);
    expect(totals.cash.payable.totalPence).toBe(300);
    expect(totals.cash.paid.totalPence).toBe(900);
    expect(totals.cash.held.totalPence).toBe(0);
    expect(totals.credit).toEqual(nothing);
  });

  test("returns zero totals for a referrer with no lines", () => {
    expect(toCommissionTotals([])).toEqual({ credit: nothing, cash: nothing });
  });

  test("credit and cash together are every penny of the lines, and neither holds the other's", () => {
    const lines = [
      { form: "credit", state: "held", amountPence: 25, releaseAt: "2026-12-01T00:00:00.000Z" },
      { form: "cash", state: "held", amountPence: 123, releaseAt: "2026-12-01T00:00:00.000Z" },
      { form: "cash", state: "held", amountPence: 389, releaseAt: "2027-03-25T00:00:00.000Z" },
      { form: "credit", state: "payable", amountPence: 50 },
      { form: "cash", state: "payable", amountPence: 369 },
      { form: "cash", state: "payable", amountPence: -123 },
      { form: "credit", state: "paid", amountPence: 75 },
      { form: "cash", state: "paid", amountPence: 500 },
      { form: "credit", state: "reversed", amountPence: 25 },
    ];
    const { credit, cash } = toCommissionTotals(lines);
    for (const state of ["held", "payable", "paid"]) {
      const ofState = lines.filter((line) => line.state === state).reduce((total, line) => total + line.amountPence, 0);
      expect(credit[state].totalPence + cash[state].totalPence, state).toBe(ofState);
    }
    expect([credit.held.totalPence, credit.payable.totalPence, credit.paid.totalPence]).toEqual([25, 50, 75]);
    expect([cash.held.totalPence, cash.payable.totalPence, cash.paid.totalPence]).toEqual([512, 246, 500]);
    expect(credit.held.releases).toEqual([{ releaseDate: "2026-12-01", amountPence: 25 }]);
  });

  test.each([undefined, "voucher"])("a line of the form %s is an error, not money left out", (form) => {
    expect(() => toCommissionTotals([{ form, state: "paid", amountPence: 100 }])).toThrow(`A commission line has the form "${form}"`);
  });
});
