// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/functions/hmrcItsaBsasAdjustPost.activity.test.js
// The token cost of an adjustment to a business source adjustable summary, for each kind of business.
// NOTE: Test data in this file (test-token, test-sub, etc.) are not real credentials

import { describe, test, beforeAll, beforeEach, expect, vi } from "vitest";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { buildHmrcEvent } from "@app/test-helpers/eventBuilders.js";
import { setupTestEnv, setupFetchMock, mockHmrcSuccess, mockHmrcError } from "@app/test-helpers/mockHelpers.js";
import {
  mockSend,
  mockLibDynamoDb,
  mockClientDynamoDb,
  MockQueryCommand,
  MockGetCommand,
  MockUpdateCommand,
} from "@app/test-helpers/dynamoDbMock.js";
import { hmrcGrantHeader } from "@app/test-helpers/hmrcGrantTestDouble.js";

vi.mock("@app/lib/mcpHmrcGrantAccess.js", async (importOriginal) =>
  (await import("@app/test-helpers/hmrcGrantTestDouble.js")).hmrcGrantAccessDouble(await importOriginal()),
);

vi.mock("@aws-sdk/lib-dynamodb", () => mockLibDynamoDb);
vi.mock("@aws-sdk/client-dynamodb", () => mockClientDynamoDb);

const mockHasTokensForActivity = vi.fn();
const mockChargeTokenOnSuccess = vi.fn();
vi.mock("@app/services/tokenEnforcement.js", () => ({
  hasTokensForActivity: (...args) => mockHasTokensForActivity(...args),
  chargeTokenOnSuccess: (...args) => mockChargeTokenOnSuccess(...args),
}));

const mockPublishActivityEvent = vi.fn();
vi.mock("@app/lib/activityAlert.js", async (importOriginal) => ({
  ...(await importOriginal()),
  publishActivityEvent: (...args) => mockPublishActivityEvent(...args),
}));

import * as selfEmployment from "@app/functions/hmrc/hmrcItsaBsasSelfEmploymentAdjustPost.js";
import * as ukProperty from "@app/functions/hmrc/hmrcItsaBsasUkPropertyAdjustPost.js";
import * as foreignProperty from "@app/functions/hmrc/hmrcItsaBsasForeignPropertyAdjustPost.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const mockFetch = setupFetchMock();

const SUMMARY = { nino: "AB123456C", calculationId: "f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c", taxYear: "2023-24" };

const ADJUSTMENTS = [
  { kind: "self-employment", handlers: selfEmployment, figures: { income: { turnover: 1000 } } },
  { kind: "UK property", handlers: ukProperty, figures: { income: { totalRentsReceived: 9000 } } },
  {
    kind: "foreign property",
    handlers: foreignProperty,
    figures: { foreignProperty: [{ countryCode: "FRA", income: { totalRentsReceived: 9000 } }] },
  },
];

describe.each(ADJUSTMENTS)("token cost of a $kind adjustment", ({ handlers, figures }) => {
  const { ingestHandler, workerHandler } = handlers;

  const adjustEvent = ({ body = {}, headers = { "x-initial-request": "true" } } = {}) =>
    buildHmrcEvent({ body: { ...SUMMARY, ...figures, ...body }, headers: { ...hmrcGrantHeader(), ...headers } });

  const workerEvent = () => ({
    Records: [
      {
        messageId: "msg-789",
        body: JSON.stringify({
          userId: "user-123",
          requestId: "req-456",
          payload: {
            ...SUMMARY,
            ...figures,
            hmrcAccessToken: "token",
            govClientHeaders: {},
            hmrcAccount: "live",
            userSub: "user-123",
          },
        }),
      },
    ],
  });

  beforeAll(async () => {
    // The vendor IP lookup runs once per module, so settle it before any test queues
    // an HMRC response - otherwise the first test's response is consumed by the lookup.
    const { detectVendorPublicIp } = await import("@app/lib/buildFraudHeaders.js");
    await detectVendorPublicIp();
  });

  beforeEach(() => {
    Object.assign(process.env, setupTestEnv());
    vi.clearAllMocks();
    mockFetch.mockReset();
    mockSend.mockImplementation(async (cmd) => {
      if (cmd instanceof MockQueryCommand) return { Items: [], Count: 0 };
      if (cmd instanceof MockGetCommand) return { Item: null };
      return {};
    });
    mockHasTokensForActivity.mockResolvedValue({ available: true, cost: 1 });
    mockChargeTokenOnSuccess.mockResolvedValue({ consumed: true, tokensRemaining: 4, cost: 1 });
  });

  test("checks for a token on the initial request before HMRC is called, and takes it after HMRC accepts", async () => {
    mockHmrcSuccess(mockFetch, {});

    const response = await ingestHandler(adjustEvent());
    expect(response.statusCode).toBe(200);

    expect(mockHasTokensForActivity).toHaveBeenCalledTimes(1);
    expect(mockHasTokensForActivity).toHaveBeenCalledWith("test-sub", "self-employed-year-end", expect.any(Object));
    expect(mockChargeTokenOnSuccess).toHaveBeenCalledTimes(1);
    expect(mockChargeTokenOnSuccess).toHaveBeenCalledWith("test-sub", "self-employed-year-end");
    const [checked] = mockHasTokensForActivity.mock.invocationCallOrder;
    const [sent] = mockFetch.mock.invocationCallOrder;
    const [charged] = mockChargeTokenOnSuccess.mock.invocationCallOrder;
    expect(checked).toBeLessThan(sent);
    expect(sent).toBeLessThan(charged);
  });

  test("answers 403 with tokens_exhausted when no token is left, and never calls HMRC", async () => {
    mockHasTokensForActivity.mockResolvedValue({ available: false, reason: "tokens_exhausted", tokensRemaining: 0 });

    const response = await ingestHandler(adjustEvent());
    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body)).toMatchObject({ message: "Token limit reached", reason: "tokens_exhausted", tokensRemaining: 0 });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(mockChargeTokenOnSuccess).not.toHaveBeenCalled();
  });

  test("answers 500 when the token check fails, and never calls HMRC", async () => {
    mockHasTokensForActivity.mockRejectedValue(new Error("the bundles table did not answer"));

    const response = await ingestHandler(adjustEvent());
    expect(response.statusCode).toBe(500);
    expect(JSON.parse(response.body).message).toBe("Token enforcement failed");

    expect(mockFetch).not.toHaveBeenCalled();
  });

  test("checks for no token when our own validation refuses the request", async () => {
    const response = await ingestHandler(adjustEvent({ body: { nino: undefined } }));
    expect(response.statusCode).toBe(400);

    expect(mockHasTokensForActivity).not.toHaveBeenCalled();
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test("takes no token for an adjustment that HMRC refuses", async () => {
    mockHmrcError(mockFetch, 400, { code: "RULE_ALREADY_ADJUSTED", message: "The summary is already adjusted" });

    const response = await ingestHandler(adjustEvent());
    expect(response.statusCode).toBe(400);

    expect(mockChargeTokenOnSuccess).not.toHaveBeenCalled();
  });

  test("the worker takes the token after HMRC accepts", async () => {
    mockHmrcSuccess(mockFetch, {});

    await workerHandler(workerEvent());

    expect(mockHasTokensForActivity).not.toHaveBeenCalled();
    expect(mockChargeTokenOnSuccess).toHaveBeenCalledTimes(1);
    expect(mockChargeTokenOnSuccess).toHaveBeenCalledWith("user-123", "self-employed-year-end");
    const completed = mockSend.mock.calls.filter(
      ([cmd]) => cmd instanceof MockUpdateCommand && cmd.input.ExpressionAttributeValues[":status"] === "completed",
    );
    expect(completed).toHaveLength(1);
  });

  test("the worker takes no token for an adjustment that HMRC refuses", async () => {
    mockHmrcError(mockFetch, 400, { code: "RULE_ALREADY_ADJUSTED", message: "The summary is already adjusted" });

    await workerHandler(workerEvent());

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockChargeTokenOnSuccess).not.toHaveBeenCalled();
  });
});
