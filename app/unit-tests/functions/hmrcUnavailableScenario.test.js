// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/functions/hmrcUnavailableScenario.test.js
// Every HMRC route with the test scenario that stands in for HMRC's 503. An alarm counts a log line of level 50 or more.

import { describe, test, beforeAll, afterAll, afterEach, expect, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { setupFetchMock, setupTestEnv } from "@app/test-helpers/mockHelpers.js";
import { mockSend, mockLibDynamoDb, mockClientDynamoDb } from "@app/test-helpers/dynamoDbMock.js";

vi.mock("@aws-sdk/lib-dynamodb", () => mockLibDynamoDb);
vi.mock("@aws-sdk/client-dynamodb", () => mockClientDynamoDb);
vi.mock("@app/lib/activityAlert.js", async (importOriginal) => ({
  ...(await importOriginal()),
  publishActivityEvent: vi.fn(async () => {}),
  publishActivityFailureEvent: vi.fn(async () => {}),
}));
vi.mock("@app/lib/emfMetrics.js", () => ({ emitMetric: vi.fn() }));

dotenvConfigIfNotBlank({ path: ".env.test" });

const { callAddOnApi } = await import("@app/services/itsaAddOnRequest.js");
const { levelOfHmrcFailure } = await import("@app/lib/sqsWorkerHelper.js");
const { context } = await import("@app/lib/logger.js");

const mockFetch = setupFetchMock();

const SCENARIO = "SUBMIT_HMRC_API_HTTP_503";
const COUNTED_LEVEL = 50;
const MAX_RECEIVES = 3;

const directory = "app/functions/hmrc";
const sources = readdirSync(directory)
  .filter((file) => file.endsWith(".js"))
  .map((file) => ({ file, source: readFileSync(`${directory}/${file}`, "utf8") }));
const routes = sources
  .filter(({ source }) => source.includes(SCENARIO) || /defineAddOnRoute\(|addOnWorkerHandler\(/.test(source))
  .map(({ file, source }) => ({ file, tableEnv: /HMRC_\w+_ASYNC_REQUESTS_TABLE_NAME/.exec(source)[0] }));

// A figure for each write that checks its body before it calls HMRC.
const BODIES = {
  "hmrcItsaBsasForeignPropertyAdjustPost.js": { foreignProperty: [{ countryCode: "FRA", income: { totalRentsReceived: 9000 } }] },
  "hmrcItsaBsasSelfEmploymentAdjustPost.js": { income: { turnover: 1000 } },
  "hmrcItsaBsasUkPropertyAdjustPost.js": { income: { totalRentsReceived: 9000 } },
  "hmrcItsaForeignPropertyAnnualPut.js": {
    foreignProperty: [{ countryCode: "ESP", allowances: { annualInvestmentAllowance: 200 } }],
  },
  "hmrcItsaForeignPropertyDetailsPost.js": { propertyName: "Villa", countryCode: "FRA" },
  "hmrcItsaForeignPropertyDetailsPut.js": { propertyName: "Villa" },
  "hmrcItsaLossesAndClaimsPut.js": { losses: { broughtForwardLosses: 100 } },
  "hmrcItsaSelfEmploymentAnnualPut.js": { allowances: { annualInvestmentAllowance: 200 } },
  "hmrcItsaTaxLiabilityAdjustmentsPut.js": { carryBackLossesDecrease: { incomeTax: 100 } },
  "hmrcItsaUkPropertyAnnualPut.js": { allowances: { annualInvestmentAllowance: 200 } },
};

// The lines that the code under test writes to its log while `run` runs.
async function linesOf(run) {
  const written = [];
  const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => written.push(String(chunk)) > 0);
  let outcome;
  try {
    outcome = await run().then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
  } finally {
    spy.mockRestore();
  }
  const lines = written
    .join("")
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
  return { ...outcome, lines, counted: lines.filter(({ level }) => level >= COUNTED_LEVEL) };
}

function recordOf({ file, receiveCount }) {
  const requestId = `req-${file}`;
  const payload = {
    testScenario: SCENARIO,
    govTestScenarioHeader: SCENARIO,
    hmrcAccessToken: "test-token",
    govClientHeaders: {},
    hmrcAccount: "live",
    userSub: "test-sub",
    userEmail: "someone@example.com",
    requestId,
    vatNumber: "111222333",
    vrn: "111222333",
    periodKey: "18A2",
    vatReturnData: {},
    nino: "AA123456A",
    taxYear: "2025-26",
    params: { taxYear: "2025-26", transactionId: "X123456790A" },
    ...BODIES[file],
  };
  return {
    messageId: "msg-1",
    attributes: { ApproximateReceiveCount: String(receiveCount) },
    body: JSON.stringify({ userId: "test-sub", requestId, payload }),
  };
}

describe("HMRC's 503, as the test scenario gives it", () => {
  beforeAll(() => {
    Object.assign(process.env, setupTestEnv());
    vi.stubEnv("SQS_MAX_RECEIVE_COUNT", String(MAX_RECEIVES));
    for (const { tableEnv } of routes) vi.stubEnv(tableEnv, process.env[tableEnv] || "test-async-requests");
    mockSend.mockImplementation(async () => ({}));
    // The create of a state benefit first reads what HMRC holds. No other route sends a request in this scenario.
    mockFetch.mockImplementation(async () => Response.json({ code: "MATCHING_RESOURCE_NOT_FOUND" }, { status: 404 }));
  });

  afterEach(() => {
    mockFetch.mockClear();
    context.enterWith(new Map());
  });

  afterAll(() => vi.unstubAllEnvs());

  test("covers the routes of the VAT, Income Tax and add-on APIs", () => {
    expect(routes.length).toBeGreaterThan(80);
  });

  test.each(routes)("$file: a worker's try that the queue repeats writes no counted line, and the last one does", async ({ file }) => {
    const { workerHandler } = await import(`../../functions/hmrc/${file}`);
    const receive = (receiveCount) => linesOf(() => workerHandler({ Records: [recordOf({ file, receiveCount })] }));

    const repeated = await receive(1);
    expect(repeated.counted).toEqual([]);
    expect(repeated.value).toEqual({ batchItemFailures: [{ itemIdentifier: "msg-1" }] });
    expect(repeated.lines.filter(({ message }) => message.includes(SCENARIO))).toEqual([expect.objectContaining({ level: 40 })]);

    const sent = mockFetch.mock.calls.map(([, { method }]) => method);
    expect(sent).toEqual(file === "hmrcItsaStateBenefitsPost.js" ? ["GET"] : []);

    const last = await receive(MAX_RECEIVES);
    expect(last.error?.message).toBe("HMRC temporary error 503");
    expect(last.counted.map(({ message }) => message)).toContain("Transient error on the record's last receive, re-throwing");
  });

  test("an answer that goes to the caller at once is an error", async () => {
    const payload = { testScenario: SCENARIO, hmrcAccount: "live", userSub: "test-sub" };
    const { counted } = await linesOf(() => callAddOnApi(payload, { method: "GET", path: "/individuals/x", version: "1.0", event: "x" }));
    expect(counted).toEqual([expect.objectContaining({ message: expect.stringContaining(SCENARIO) })]);
  });

  test("in a worker, only a status that the queue tries again is a warning", () => {
    expect([429, 500, 503, 504].map(levelOfHmrcFailure)).toEqual(["error", "error", "error", "error"]);
    context.enterWith(new Map([["sqsWorker", true]]));
    expect([400, 429, 500, 503, 504].map(levelOfHmrcFailure)).toEqual(["error", "warn", "error", "warn", "warn"]);
  });
});
