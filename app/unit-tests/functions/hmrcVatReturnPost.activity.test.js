// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/functions/hmrcVatReturnPost.activity.test.js
// NOTE: Test data in this file (test-token, test-sub, etc.) are not real credentials

import { describe, test, beforeAll, beforeEach, afterEach, expect, vi } from "vitest";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { buildHmrcEvent, buildAuthorizerContext } from "@app/test-helpers/eventBuilders.js";
import { hmrcGrantHeader } from "@app/test-helpers/hmrcGrantTestDouble.js";
import { setupTestEnv, setupFetchMock, mockHmrcSuccess, mockHmrcError } from "@app/test-helpers/mockHelpers.js";
import {
  mockSend,
  mockLibDynamoDb,
  mockClientDynamoDb,
  MockQueryCommand,
  MockPutCommand,
  MockGetCommand,
  MockUpdateCommand,
} from "@app/test-helpers/dynamoDbMock.js";

vi.mock("@aws-sdk/lib-dynamodb", () => mockLibDynamoDb);
vi.mock("@aws-sdk/client-dynamodb", () => mockClientDynamoDb);

const mockSqsSend = vi.fn();
vi.mock("@aws-sdk/client-sqs", () => {
  class SQSClient {
    constructor(_config) {}
    send(cmd) {
      return mockSqsSend(cmd);
    }
  }
  class SendMessageCommand {
    constructor(input) {
      this.input = input;
    }
  }
  return { SQSClient, SendMessageCommand };
});

const mockGetVatObligations = vi.fn();
vi.mock("@app/functions/hmrc/hmrcVatObligationGet.js", () => ({
  getVatObligations: (...args) => mockGetVatObligations(...args),
}));

const mockHasTokensForActivity = vi.fn();
const mockChargeTokenOnSuccess = vi.fn();
vi.mock("@app/services/tokenEnforcement.js", () => ({
  hasTokensForActivity: (...args) => mockHasTokensForActivity(...args),
  chargeTokenOnSuccess: (...args) => mockChargeTokenOnSuccess(...args),
}));

// Capture activity events and metrics rather than reaching EventBridge or the log stream.
const mockPublishActivityEvent = vi.fn();
const mockPublishActivityFailureEvent = vi.fn();
vi.mock("@app/lib/activityAlert.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    publishActivityEvent: (...args) => mockPublishActivityEvent(...args),
    publishActivityFailureEvent: (...args) => mockPublishActivityFailureEvent(...args),
  };
});

const mockEmitMetric = vi.fn();
vi.mock("@app/lib/emfMetrics.js", () => ({
  emitMetric: (...args) => mockEmitMetric(...args),
}));

const mockEnforceBundles = vi.hoisted(() => vi.fn());
vi.mock("@app/services/bundleManagement.js", async (importOriginal) => {
  const actual = await importOriginal();
  mockEnforceBundles.mockImplementation(actual.enforceBundles);
  return { ...actual, enforceBundles: (...args) => mockEnforceBundles(...args) };
});

vi.mock("@app/lib/mcpHmrcGrantAccess.js", async (importOriginal) =>
  (await import("@app/test-helpers/hmrcGrantTestDouble.js")).hmrcGrantAccessDouble(await importOriginal()),
);

import { ingestHandler as hmrcVatReturnPostHandler } from "@app/functions/hmrc/hmrcVatReturnPost.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const mockFetch = setupFetchMock();

const TEST_PERIOD_START = "2017-04-01";
const TEST_PERIOD_END = "2017-06-30";
// The VAT form fills the boxes from records and sends how; the route refuses a return that names none.
const RECORDS_FILL = { route: "diya-gl-book", fileName: "book.diya-gl.zip", periodStart: TEST_PERIOD_START, periodEnd: TEST_PERIOD_END };
const TEST_VRN = "111222333";

function mockObligationsSuccess(periodKey = "18A2") {
  mockGetVatObligations.mockResolvedValue({
    obligations: { obligations: [{ periodKey, start: TEST_PERIOD_START, end: TEST_PERIOD_END, status: "O" }] },
    hmrcResponse: { ok: true, status: 200 },
  });
}

function buildSubmissionEvent(headers = {}, authorizer) {
  return buildHmrcEvent({
    headers: { ...hmrcGrantHeader("test-token"), ...headers },
    authorizer,
    body: {
      vatNumber: TEST_VRN,
      periodStart: TEST_PERIOD_START,
      periodEnd: TEST_PERIOD_END,
      vatDue: 100,
      fillSource: RECORDS_FILL,
    },
  });
}

function failureEventsWithCategory(category) {
  return mockPublishActivityFailureEvent.mock.calls.filter((call) => call[0].failure === category);
}

function metricCalls(metricName) {
  return mockEmitMetric.mock.calls.filter((call) => call[0].metricName === metricName);
}

async function storedReceiptItems() {
  const lib = await import("@aws-sdk/lib-dynamodb");
  return mockSend.mock.calls
    .filter((call) => call[0] instanceof lib.PutCommand && call[0].input.TableName === process.env.RECEIPTS_DYNAMODB_TABLE_NAME)
    .map((call) => call[0].input.Item);
}

describe("hmrcVatReturnPost activity events and business metrics", () => {
  beforeAll(async () => {
    // The vendor IP lookup runs once per module, so settle it before any test queues
    // an HMRC response — otherwise the first test's response is consumed by the lookup.
    const { detectVendorPublicIp } = await import("@app/lib/buildFraudHeaders.js");
    await detectVendorPublicIp();
  });

  beforeEach(() => {
    Object.assign(process.env, setupTestEnv());
    vi.clearAllMocks();
    mockSend.mockImplementation(async (cmd) => {
      if (cmd instanceof MockQueryCommand) return { Items: [], Count: 0 };
      if (cmd instanceof MockPutCommand) return {};
      if (cmd instanceof MockUpdateCommand) return {};
      if (cmd instanceof MockGetCommand) return { Item: null };
      return {};
    });
    mockObligationsSuccess();
    mockHasTokensForActivity.mockResolvedValue({ available: true, cost: 1 });
    mockChargeTokenOnSuccess.mockResolvedValue({ consumed: true, tokensRemaining: 2, cost: 1 });
  });

  test("a successful submission's event and receipt carry the route its boxes were filled by", async () => {
    mockHmrcSuccess(mockFetch, { formBundleNumber: "123456789012", processingDate: "2023-01-01T12:00:00.000Z" });
    const fillSource = {
      route: "spreadsheet",
      fileName: "Vatreturns.xlsx",
      fileSha256: "c".repeat(64),
      periodStart: TEST_PERIOD_START,
      periodEnd: TEST_PERIOD_END,
    };
    const event = buildHmrcEvent({
      headers: hmrcGrantHeader("test-token"),
      body: { vatNumber: TEST_VRN, periodStart: TEST_PERIOD_START, periodEnd: TEST_PERIOD_END, vatDue: 100, fillSource },
    });

    const response = await hmrcVatReturnPostHandler(event);
    expect(response.statusCode).toBe(200);

    expect(mockPublishActivityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: "vat-return-submitted", detail: { fillSource: "spreadsheet" } }),
    );
    const receiptPuts = mockSend.mock.calls
      .map(([command]) => command)
      .filter((command) => command instanceof MockPutCommand && command.input?.Item?.receipt?.formBundleNumber === "123456789012");
    expect(receiptPuts.map((command) => command.input.Item.receipt.fillSource)).toContainEqual(fillSource);
  });

  test("a successful submission emits a success metric alongside the success event", async () => {
    mockHmrcSuccess(mockFetch, { formBundleNumber: "123456789012", processingDate: "2023-01-01T12:00:00.000Z" });

    const response = await hmrcVatReturnPostHandler(buildSubmissionEvent());
    expect(response.statusCode).toBe(200);

    expect(mockPublishActivityEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: "vat-return-submitted", actor: "customer", userSub: "test-sub" }),
    );
    expect(metricCalls("VatSubmissionSuccess")).toHaveLength(1);
    expect(metricCalls("VatSubmissionSuccess")[0][0]).toMatchObject({
      namespace: "Submit/Business",
      dimensions: { Actor: "customer" },
    });
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(0);
  });

  test("an HMRC 5xx rejection emits both a failure event and a failure metric", async () => {
    mockHmrcError(mockFetch, 503, { code: "SERVICE_UNAVAILABLE", message: "Service temporarily unavailable" });

    await hmrcVatReturnPostHandler(buildSubmissionEvent());

    const rejections = failureEventsWithCategory("hmrc-rejected");
    expect(rejections).toHaveLength(1);
    expect(rejections[0][0]).toMatchObject({
      event: "vat-return-failed",
      actor: "customer",
      detail: { hmrcStatus: 503 },
    });
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(1);
    expect(metricCalls("VatSubmissionSuccess")).toHaveLength(0);
  });

  test("no VRN or HMRC response body reaches the failure event", async () => {
    mockHmrcError(mockFetch, 400, { code: "INVALID_VRN", message: `The VRN ${TEST_VRN} is invalid` });

    await hmrcVatReturnPostHandler(buildSubmissionEvent());

    const published = JSON.stringify(failureEventsWithCategory("hmrc-rejected")[0][0]);
    expect(published).not.toContain(TEST_VRN);
    expect(published).not.toContain("INVALID_VRN");
    expect(published).not.toContain("test-token");
  });

  test("an unmatched obligation records the block without a failure metric", async () => {
    mockGetVatObligations.mockResolvedValue({
      obligations: { obligations: [] },
      hmrcResponse: { ok: true, status: 200 },
    });

    const response = await hmrcVatReturnPostHandler(buildSubmissionEvent());
    expect(response.statusCode).toBe(400);

    expect(failureEventsWithCategory("obligation-not-matched")).toHaveLength(1);
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(0);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  describe("a period whose last day is not past in the UK", () => {
    const HMRC_FILES = { formBundleNumber: "123456789012", processingDate: "2026-07-01T00:00:00.000Z" };

    function submissionFor(end, more = {}, headers = {}) {
      const start = "2026-04-01";
      mockGetVatObligations.mockResolvedValue({
        obligations: { obligations: [{ periodKey: "26A2", start, end, status: "O" }] },
        hmrcResponse: { ok: true, status: 200 },
      });
      const fillSource = { ...RECORDS_FILL, periodStart: start, periodEnd: end };
      return buildHmrcEvent({
        headers: { ...hmrcGrantHeader("test-token"), ...headers },
        body: { vatNumber: TEST_VRN, periodStart: start, periodEnd: end, vatDue: 100, fillSource, ...more },
      });
    }

    afterEach(() => vi.useRealTimers());

    test.each([
      ["in winter", "2026-12-31T23:30:00Z", "2026-12-30", "2026-12-31", "1 Jan 2027", "2027-01-01", "2 Jan 2027"],
      ["in summer time", "2026-06-30T23:30:00Z", "2026-06-30", "2026-07-01", "2 Jul 2026", "2026-07-02", "3 Jul 2026"],
    ])(
      "is refused with a 400 %s and no failure metric, and yesterday's is sent",
      async (name, now, ended, today, afterToday, tomorrow, afterTomorrow) => {
        vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
        for (const [end, sendFrom] of [
          [today, afterToday],
          [tomorrow, afterTomorrow],
        ]) {
          vi.clearAllMocks();
          const response = await hmrcVatReturnPostHandler(submissionFor(end));
          expect(response.statusCode).toBe(400);
          const body = JSON.parse(response.body);
          expect(body.message).toContain(`has not ended. HMRC takes the return from ${sendFrom}.`);
          expect(body).toMatchObject({ reason: "period_not_ended", periodEnd: end });
          expect(failureEventsWithCategory("period-not-ended")).toHaveLength(1);
          expect(metricCalls("VatSubmissionFailure")).toHaveLength(0);
          expect(mockFetch).not.toHaveBeenCalled();
        }
        mockHmrcSuccess(mockFetch, HMRC_FILES);
        expect((await hmrcVatReturnPostHandler(submissionFor(ended))).statusCode).toBe(200);
      },
    );

    test("is judged by the last day of HMRC's period, not by the date entered a day before it", async () => {
      vi.useFakeTimers({ now: new Date("2026-06-30T12:00:00Z"), toFake: ["Date"] });
      const event = submissionFor("2026-06-30", {
        periodEnd: "2026-06-29",
        fillSource: { ...RECORDS_FILL, periodStart: "2026-04-01", periodEnd: "2026-06-29" },
      });
      const response = await hmrcVatReturnPostHandler(event);
      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body)).toMatchObject({ reason: "period_not_ended", periodEnd: "2026-06-30" });
    });

    test("goes to HMRC's test service when the tester takes whatever period it has open", async () => {
      vi.useFakeTimers({ now: new Date("2026-06-30T12:00:00Z"), toFake: ["Date"] });
      mockHmrcSuccess(mockFetch, HMRC_FILES);
      const event = submissionFor("2026-09-30", { allowSyntheticObligations: true }, { hmrcAccount: "synthetic" });
      expect((await hmrcVatReturnPostHandler(event)).statusCode).toBe(200);
    });
  });

  test("HMRC's own refusal of a period that has not ended is no failed filing, and any other 403 still is", async () => {
    const refusal = (code) => ({ code: "BUSINESS_ERROR", message: "Business validation error", errors: [{ code, message: code }] });
    mockHmrcError(mockFetch, 403, refusal("TAX_PERIOD_NOT_ENDED"));
    expect((await hmrcVatReturnPostHandler(buildSubmissionEvent())).statusCode).toBe(403);
    expect(failureEventsWithCategory("hmrc-rejected")).toHaveLength(1);
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(0);

    mockHmrcError(mockFetch, 403, refusal("INSOLVENT_TRADER"));
    await hmrcVatReturnPostHandler(buildSubmissionEvent());
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(1);
  });

  test("a refusal by the entitlement check records the block without a failure metric", async () => {
    const { BundleEntitlementError } = await import("@app/services/bundleManagement.js");
    mockEnforceBundles.mockRejectedValueOnce(new BundleEntitlementError("no bundle", { code: "BUNDLE_ENTITLEMENT_REQUIRED" }));

    const response = await hmrcVatReturnPostHandler(buildSubmissionEvent());
    expect(response.statusCode).toBe(403);

    expect(failureEventsWithCategory("access-denied")).toHaveLength(1);
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(0);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test("an already filed period records the block without a failure metric", async () => {
    mockGetVatObligations.mockResolvedValue({
      obligations: {
        obligations: [
          { start: TEST_PERIOD_START, end: TEST_PERIOD_END, due: "2023-05-07", status: "F", periodKey: "18A1", received: "2023-04-20" },
        ],
      },
      hmrcResponse: { ok: true, status: 200 },
    });

    const response = await hmrcVatReturnPostHandler(buildSubmissionEvent());
    expect(response.statusCode).toBe(409);

    expect(failureEventsWithCategory("obligation-already-fulfilled")).toHaveLength(1);
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(0);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test("an obligations lookup failure reports the HMRC status without a payload", async () => {
    mockGetVatObligations.mockResolvedValue({
      obligations: { obligations: [] },
      hmrcResponse: { ok: false, status: 503 },
    });

    await hmrcVatReturnPostHandler(buildSubmissionEvent());

    const lookupFailures = failureEventsWithCategory("obligation-lookup-failed");
    expect(lookupFailures).toHaveLength(1);
    expect(lookupFailures[0][0].detail).toEqual({ hmrcStatus: 503 });
  });

  test("an obligations lookup refusal reports HMRC's code with its status", async () => {
    mockGetVatObligations.mockResolvedValue({
      obligations: { obligations: [] },
      hmrcResponse: {
        ok: false,
        status: 403,
        data: { code: "CLIENT_OR_AGENT_NOT_AUTHORISED", message: "The client and/or agent is not authorised" },
      },
    });

    await hmrcVatReturnPostHandler(buildSubmissionEvent());

    const lookupFailures = failureEventsWithCategory("obligation-lookup-failed");
    expect(lookupFailures).toHaveLength(1);
    expect(lookupFailures[0][0].detail).toEqual({ hmrcStatus: 403, hmrcCode: "CLIENT_OR_AGENT_NOT_AUTHORISED" });
  });

  test("an exhausted submission allowance reports itself as a failed filing", async () => {
    mockHasTokensForActivity.mockResolvedValue({ available: false, reason: "tokens_exhausted", tokensRemaining: 0 });

    const response = await hmrcVatReturnPostHandler(buildSubmissionEvent({ "x-initial-request": "true" }));
    expect(response.statusCode).toBe(403);

    expect(failureEventsWithCategory("tokens-exhausted")).toHaveLength(1);
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(1);
    expect(mockChargeTokenOnSuccess).not.toHaveBeenCalled();
  });

  test("a successful submission charges the token only after HMRC accepts it", async () => {
    mockHmrcSuccess(mockFetch, { formBundleNumber: "123456789012", processingDate: "2023-01-01T12:00:00.000Z" });

    const response = await hmrcVatReturnPostHandler(buildSubmissionEvent({ "x-initial-request": "true" }));
    expect(response.statusCode).toBe(200);

    expect(mockChargeTokenOnSuccess).toHaveBeenCalledTimes(1);
    expect(mockChargeTokenOnSuccess).toHaveBeenCalledWith("test-sub", "submit-vat");
    const chargeCallOrder = mockChargeTokenOnSuccess.mock.invocationCallOrder[0];
    const fetchCallOrder = mockFetch.mock.invocationCallOrder[0];
    expect(fetchCallOrder).toBeLessThan(chargeCallOrder);
  });

  test("an HMRC rejection never charges a token", async () => {
    mockHmrcError(mockFetch, 503, { code: "SERVICE_UNAVAILABLE", message: "Service temporarily unavailable" });

    await hmrcVatReturnPostHandler(buildSubmissionEvent({ "x-initial-request": "true" }));

    expect(mockChargeTokenOnSuccess).not.toHaveBeenCalled();
  });

  test("a customer validation rejection (400) never charges a token", async () => {
    mockHmrcError(mockFetch, 400, { code: "INVALID_VRN", message: `The VRN ${TEST_VRN} is invalid` });

    await hmrcVatReturnPostHandler(buildSubmissionEvent({ "x-initial-request": "true" }));

    expect(mockChargeTokenOnSuccess).not.toHaveBeenCalled();
  });

  test("an internal error while resolving the period reports itself as a failed filing", async () => {
    mockGetVatObligations.mockRejectedValue(new Error("obligations unavailable"));

    const response = await hmrcVatReturnPostHandler(buildSubmissionEvent());
    expect(response.statusCode).toBe(500);

    expect(failureEventsWithCategory("internal-error")).toHaveLength(1);
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(1);
  });

  test("the stored receipt records the filer as a customer", async () => {
    mockHmrcSuccess(mockFetch, { formBundleNumber: "123456789012", processingDate: "2023-01-01T12:00:00.000Z" });

    await hmrcVatReturnPostHandler(buildSubmissionEvent());

    const receipts = await storedReceiptItems();
    expect(receipts).toHaveLength(1);
    expect(receipts[0].actor).toBe("customer");
    expect(receipts[0].receipt).toBeDefined();
    expect(receipts[0].hashedSub).toBeDefined();
  });

  test("the stored receipt records a test submission as test-user", async () => {
    mockHmrcSuccess(mockFetch, { formBundleNumber: "123456789012", processingDate: "2023-01-01T12:00:00.000Z" });

    // No email on the token here (the case a token carries no email claim at all), so the
    // requestId prefix is the only signal resolveActorClass() has to go on.
    const noEmailAuthorizer = buildAuthorizerContext("test-sub", "test", "");
    await hmrcVatReturnPostHandler(buildSubmissionEvent({ "x-request-id": "test_run-1", "x-initial-request": "true" }, noEmailAuthorizer));

    const receipts = await storedReceiptItems();
    expect(receipts).toHaveLength(1);
    expect(receipts[0].actor).toBe("test-user");
  });

  test("a test run is classified as test-user on the event and metric for real errors", async () => {
    mockHmrcError(mockFetch, 503, { code: "SERVICE_UNAVAILABLE", message: "Service temporarily unavailable" });

    const noEmailAuthorizer = buildAuthorizerContext("test-sub", "test", "");
    await hmrcVatReturnPostHandler(buildSubmissionEvent({ "x-request-id": "test_run-1", "x-initial-request": "true" }, noEmailAuthorizer));

    expect(failureEventsWithCategory("hmrc-rejected")[0][0].actor).toBe("test-user");
    expect(metricCalls("VatSubmissionFailure")[0][0].dimensions).toEqual({ Actor: "test-user" });
  });

  test("a signed-in synthetic lane email classifies as test-user even without the requestId prefix", async () => {
    mockHmrcSuccess(mockFetch, { formBundleNumber: "123456789012", processingDate: "2023-01-01T12:00:00.000Z" });

    const syntheticAuthorizer = buildAuthorizerContext("synthetic-sub", "synthetic", "synthetic-local@test.diyaccounting.co.uk");
    await hmrcVatReturnPostHandler(buildSubmissionEvent({}, syntheticAuthorizer));

    expect(mockPublishActivityEvent).toHaveBeenCalledWith(expect.objectContaining({ event: "vat-return-submitted", actor: "test-user" }));
  });

  test("a customer-side 400 error emits an activity event but not a failure metric", async () => {
    mockHmrcError(mockFetch, 400, { code: "INVALID_OBLIGATION", message: "No matching obligation found for date range" });

    await hmrcVatReturnPostHandler(buildSubmissionEvent());

    const rejections = failureEventsWithCategory("hmrc-rejected");
    expect(rejections).toHaveLength(1);
    expect(rejections[0][0]).toMatchObject({
      event: "vat-return-failed",
      actor: "customer",
      detail: { hmrcStatus: 400 },
    });
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(0);
    expect(metricCalls("VatSubmissionSuccess")).toHaveLength(0);
  });

  test("an HMRC 5xx error emits both an activity event and a failure metric", async () => {
    mockHmrcError(mockFetch, 503, { code: "SERVICE_UNAVAILABLE", message: "Service temporarily unavailable" });

    await hmrcVatReturnPostHandler(buildSubmissionEvent());

    const rejections = failureEventsWithCategory("hmrc-rejected");
    expect(rejections).toHaveLength(1);
    expect(rejections[0][0]).toMatchObject({
      event: "vat-return-failed",
      actor: "customer",
      detail: { hmrcStatus: 503 },
    });
    expect(metricCalls("VatSubmissionFailure")).toHaveLength(1);
    expect(metricCalls("VatSubmissionSuccess")).toHaveLength(0);
  });
});
