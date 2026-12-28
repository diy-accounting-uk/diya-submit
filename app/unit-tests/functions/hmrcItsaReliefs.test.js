// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/functions/hmrcItsaReliefs.test.js
import { describe, test, beforeAll, beforeEach, expect, vi } from "vitest";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { buildHmrcEvent } from "@app/test-helpers/eventBuilders.js";
import { setupTestEnv, setupFetchMock, mockHmrcError, mockHmrcSuccess } from "@app/test-helpers/mockHelpers.js";
import { hmrcGrantHeader } from "@app/test-helpers/hmrcGrantTestDouble.js";

vi.mock("@app/lib/mcpHmrcGrantAccess.js", async (importOriginal) =>
  (await import("@app/test-helpers/hmrcGrantTestDouble.js")).hmrcGrantAccessDouble(await importOriginal()),
);

const mockSend = vi.fn();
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

vi.mock("@aws-sdk/lib-dynamodb", () => {
  class PutCommand {
    constructor(input) {
      this.input = input;
    }
  }
  class QueryCommand {
    constructor(input) {
      this.input = input;
    }
  }
  class DeleteCommand {
    constructor(input) {
      this.input = input;
    }
  }
  class GetCommand {
    constructor(input) {
      this.input = input;
    }
  }
  class UpdateCommand {
    constructor(input) {
      this.input = input;
    }
  }
  return {
    DynamoDBDocumentClient: { from: () => ({ send: mockSend }) },
    PutCommand,
    QueryCommand,
    DeleteCommand,
    GetCommand,
    UpdateCommand,
  };
});

vi.mock("@aws-sdk/client-dynamodb", () => {
  class DynamoDBClient {
    constructor(_config) {}
  }
  return { DynamoDBClient };
});

const mockEventBridgeSend = vi.fn().mockResolvedValue({});
vi.mock("@aws-sdk/client-eventbridge", () => ({
  EventBridgeClient: class {
    send(...args) {
      return mockEventBridgeSend(...args);
    }
  },
  PutEventsCommand: class {
    constructor(input) {
      this.input = input;
    }
  },
}));

import { detectVendorPublicIp } from "@app/lib/buildFraudHeaders.js";
import * as pensionReliefsGet from "@app/functions/hmrc/hmrcItsaPensionReliefsGet.js";
import * as pensionReliefsPut from "@app/functions/hmrc/hmrcItsaPensionReliefsPut.js";
import * as pensionReliefsDelete from "@app/functions/hmrc/hmrcItsaPensionReliefsDelete.js";
import * as giftAidGet from "@app/functions/hmrc/hmrcItsaGiftAidGet.js";
import * as giftAidPut from "@app/functions/hmrc/hmrcItsaGiftAidPut.js";
import * as giftAidDelete from "@app/functions/hmrc/hmrcItsaGiftAidDelete.js";
import * as stateBenefitsGet from "@app/functions/hmrc/hmrcItsaStateBenefitsGet.js";
import * as stateBenefitsPost from "@app/functions/hmrc/hmrcItsaStateBenefitsPost.js";
import * as stateBenefitsDelete from "@app/functions/hmrc/hmrcItsaStateBenefitsDelete.js";
import * as stateBenefitAmountsPut from "@app/functions/hmrc/hmrcItsaStateBenefitAmountsPut.js";
import * as childBenefitChargeGet from "@app/functions/hmrc/hmrcItsaChildBenefitChargeGet.js";
import * as childBenefitChargePut from "@app/functions/hmrc/hmrcItsaChildBenefitChargePut.js";
import * as childBenefitChargeDelete from "@app/functions/hmrc/hmrcItsaChildBenefitChargeDelete.js";
import * as incomeSummaryGet from "@app/functions/hmrc/hmrcItsaIncomeSummaryGet.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const NINO = "AB123456C";
const TAX_YEAR = "2025-26";
const BENEFIT_ID = "b1e8057e-fbbc-47a8-a8b4-78d9f015c253";
const BASE = `/individuals`;

const CASES = [
  {
    name: "pension reliefs read",
    handler: pensionReliefsGet,
    method: "GET",
    version: "3.0",
    path: `${BASE}/reliefs/pensions/${NINO}/${TAX_YEAR}`,
  },
  {
    name: "pension reliefs save",
    handler: pensionReliefsPut,
    method: "PUT",
    version: "3.0",
    path: `${BASE}/reliefs/pensions/${NINO}/${TAX_YEAR}`,
    fields: { pensionReliefs: { regularPensionContributions: "1200.555", retirementAnnuityPayments: "" } },
    hmrcBody: { pensionReliefs: { regularPensionContributions: 1200.56 } },
    receiptKind: "itsa-pension-reliefs",
  },
  {
    name: "pension reliefs delete",
    handler: pensionReliefsDelete,
    method: "DELETE",
    version: "3.0",
    path: `${BASE}/reliefs/pensions/${NINO}/${TAX_YEAR}`,
  },
  {
    name: "Gift Aid read",
    handler: giftAidGet,
    method: "GET",
    version: "3.0",
    path: `${BASE}/reliefs/charitable-giving/${NINO}/${TAX_YEAR}`,
  },
  {
    name: "Gift Aid save",
    handler: giftAidPut,
    method: "PUT",
    version: "3.0",
    path: `${BASE}/reliefs/charitable-giving/${NINO}/${TAX_YEAR}`,
    fields: { giftAidPayments: { totalAmount: 500, oneOffAmount: 100 }, gifts: { sharesOrSecurities: 250 } },
    hmrcBody: { giftAidPayments: { totalAmount: 500, oneOffAmount: 100 }, gifts: { sharesOrSecurities: 250 } },
    receiptKind: "itsa-gift-aid",
  },
  {
    name: "Gift Aid delete",
    handler: giftAidDelete,
    method: "DELETE",
    version: "3.0",
    path: `${BASE}/reliefs/charitable-giving/${NINO}/${TAX_YEAR}`,
  },
  {
    name: "state benefits list",
    handler: stateBenefitsGet,
    method: "GET",
    version: "2.0",
    path: `${BASE}/state-benefits/${NINO}/${TAX_YEAR}`,
  },
  {
    name: "state benefit add",
    handler: stateBenefitsPost,
    method: "POST",
    version: "2.0",
    path: `${BASE}/state-benefits/${NINO}/${TAX_YEAR}`,
    fields: { benefitType: "jobSeekersAllowance", startDate: "2025-05-01", endDate: "" },
    hmrcBody: { benefitType: "jobSeekersAllowance", startDate: "2025-05-01" },
    receiptKind: "itsa-state-benefits",
    hmrcAnswer: { benefitId: BENEFIT_ID },
    readsFirst: true,
  },
  {
    name: "state benefit delete",
    handler: stateBenefitsDelete,
    method: "DELETE",
    version: "2.0",
    path: `${BASE}/state-benefits/${NINO}/${TAX_YEAR}/${BENEFIT_ID}`,
    fields: { benefitId: BENEFIT_ID },
  },
  {
    name: "state benefit amounts save",
    handler: stateBenefitAmountsPut,
    method: "PUT",
    version: "2.0",
    path: `${BASE}/state-benefits/${NINO}/${TAX_YEAR}/${BENEFIT_ID}/amounts`,
    fields: { benefitId: BENEFIT_ID, amount: 3200, taxPaid: 0 },
    hmrcBody: { amount: 3200, taxPaid: 0 },
    receiptKind: "itsa-state-benefits",
  },
  {
    name: "Child Benefit charge read",
    handler: childBenefitChargeGet,
    method: "GET",
    version: "3.0",
    path: `${BASE}/charges/high-income-child-benefit/${NINO}/${TAX_YEAR}`,
  },
  {
    name: "Child Benefit charge save",
    handler: childBenefitChargePut,
    method: "PUT",
    version: "3.0",
    path: `${BASE}/charges/high-income-child-benefit/${NINO}/${TAX_YEAR}`,
    fields: { amountOfChildBenefitReceived: 1331.2, numberOfChildren: "1", dateCeased: "" },
    hmrcBody: { amountOfChildBenefitReceived: 1331.2, numberOfChildren: 1 },
    receiptKind: "itsa-child-benefit-charge",
  },
  {
    name: "Child Benefit charge delete",
    handler: childBenefitChargeDelete,
    method: "DELETE",
    version: "3.0",
    path: `${BASE}/charges/high-income-child-benefit/${NINO}/${TAX_YEAR}`,
  },
  {
    name: "income summary read",
    handler: incomeSummaryGet,
    method: "GET",
    version: "3.0",
    path: `${BASE}/self-assessment/income-summary/${NINO}/self-employment/${TAX_YEAR}/XAIS12345678901`,
    fields: { typeOfBusiness: "self-employment", businessId: "XAIS12345678901" },
  },
];

let mockFetch;

function hmrcCalls() {
  return mockFetch.mock.calls.filter((call) => String(call[0]).startsWith(process.env.HMRC_BASE_URI));
}

function receiptPuts() {
  return mockSend.mock.calls
    .map((call) => call[0])
    .filter((cmd) => cmd.input?.TableName === process.env.RECEIPTS_DYNAMODB_TABLE_NAME && cmd.input?.Item);
}

function buildEvent(testCase, { fields = {}, headers = {} } = {}) {
  const all = { nino: NINO, taxYear: TAX_YEAR, ...(testCase.fields || {}), ...fields };
  const params = Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined));
  const readsQuery = testCase.method === "GET" || testCase.method === "DELETE";
  const event = buildHmrcEvent({
    ...(readsQuery ? { body: undefined, queryStringParameters: params } : { body: params }),
    headers: { ...hmrcGrantHeader(), ...headers },
  });
  event.requestContext.http.method = testCase.method;
  return event;
}

const NOT_FOUND = { code: "MATCHING_RESOURCE_NOT_FOUND", message: "Matching resource not found" };

function mockHmrcAnswer(testCase) {
  if (testCase.readsFirst) mockHmrcError(mockFetch, 404, NOT_FOUND);
  if (testCase.method === "GET" || testCase.hmrcAnswer) {
    mockHmrcSuccess(mockFetch, testCase.hmrcAnswer || { submittedOn: "2026-01-01T00:00:00.000Z" });
  } else {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 204,
      json: () => Promise.reject(new Error("no body")),
      text: () => Promise.resolve(""),
    });
  }
}

describe("Income Tax reliefs add-on handlers", () => {
  beforeAll(async () => {
    const ipFetch = setupFetchMock();
    ipFetch.mockResolvedValue({ ok: true, status: 200, text: () => Promise.resolve("203.0.113.6") });
    await detectVendorPublicIp();
  });

  beforeEach(() => {
    Object.assign(process.env, setupTestEnv());
    mockFetch = setupFetchMock();
    vi.resetAllMocks();
    mockEventBridgeSend.mockResolvedValue({});
    mockSend.mockImplementation(async (cmd) => {
      const lib = await import("@aws-sdk/lib-dynamodb");
      if (cmd instanceof lib.QueryCommand) return { Items: [], Count: 0 };
      if (cmd instanceof lib.GetCommand) return { Item: null };
      return {};
    });
  });

  test.each(CASES.map((testCase) => [testCase.name, testCase]))(
    "%s calls HMRC's endpoint with its API version",
    async (_name, testCase) => {
      mockHmrcAnswer(testCase);
      const response = await testCase.handler.ingestHandler(buildEvent(testCase));

      expect(response.statusCode).toBeLessThan(300);
      expect(hmrcCalls()).toHaveLength(testCase.readsFirst ? 2 : 1);
      const [calledUrl, calledInit] = hmrcCalls().at(-1);
      expect(calledUrl).toBe(`${process.env.HMRC_BASE_URI}${testCase.path}`);
      expect(calledInit.method).toBe(testCase.method);
      expect(calledInit.headers.Accept).toBe(`application/vnd.hmrc.${testCase.version}+json`);
      if (testCase.hmrcBody) expect(JSON.parse(calledInit.body)).toEqual(testCase.hmrcBody);
    },
  );

  test.each(CASES.map((testCase) => [testCase.name, testCase]))("%s stores a receipt only for a write", async (_name, testCase) => {
    mockHmrcAnswer(testCase);
    const response = await testCase.handler.ingestHandler(buildEvent(testCase));
    const puts = receiptPuts();
    if (testCase.receiptKind) {
      expect(puts).toHaveLength(1);
      expect(JSON.stringify(puts[0].input.Item)).toContain(testCase.receiptKind);
      expect(JSON.parse(response.body).receiptId).toContain(testCase.receiptKind);
    } else {
      expect(puts).toHaveLength(0);
    }
  });

  test.each(CASES.map((testCase) => [testCase.name, testCase]))(
    "%s refuses a malformed NINO before calling HMRC",
    async (_name, testCase) => {
      const response = await testCase.handler.ingestHandler(buildEvent(testCase, { fields: { nino: "nope" } }));
      expect(response.statusCode).toBe(400);
      expect(hmrcCalls()).toHaveLength(0);
    },
  );

  test.each(CASES.map((testCase) => [testCase.name, testCase]))(
    "%s refuses a malformed tax year before calling HMRC",
    async (_name, testCase) => {
      const response = await testCase.handler.ingestHandler(buildEvent(testCase, { fields: { taxYear: "2025" } }));
      expect(response.statusCode).toBe(400);
      expect(hmrcCalls()).toHaveLength(0);
    },
  );

  test.each(CASES.map((testCase) => [testCase.name, testCase]))("%s answers HMRC's 404 as a 404", async (_name, testCase) => {
    if (testCase.readsFirst) mockHmrcError(mockFetch, 404, NOT_FOUND);
    mockHmrcError(mockFetch, 404, NOT_FOUND);
    const response = await testCase.handler.ingestHandler(buildEvent(testCase));
    expect(response.statusCode).toBe(404);
    expect(receiptPuts()).toHaveLength(0);
  });

  describe("a new state benefit", () => {
    const ADD = CASES.find(({ name }) => name === "state benefit add");
    const HELD = { benefitType: "jobSeekersAllowance", benefitId: BENEFIT_ID, startDate: "2025-05-01" };
    const add = async (fields = {}) => {
      const response = await stateBenefitsPost.ingestHandler(buildEvent(ADD, { fields }));
      return { status: response.statusCode, body: JSON.parse(response.body), methods: hmrcCalls().map(([, { method }]) => method) };
    };

    test.each([
      ["the person added", { customerAddedStateBenefits: [HELD] }],
      ["HMRC holds from its own records", { stateBenefits: [HELD] }],
    ])("with the type and the dates of one that %s is refused, and nothing is sent", async (_name, held) => {
      mockHmrcSuccess(mockFetch, held);
      const { status, body, methods } = await add();
      expect(methods).toEqual(["GET"]);
      expect(status).toBe(422);
      expect(body.responseBody.code).toBe("STATE_BENEFIT_ALREADY_HELD");
      expect(body.message).toContain("HMRC already holds Jobseeker's Allowance, from 1 May 2025, for 2025-26, so nothing was sent.");
      expect(body.message).toContain("To change its amounts, save them on the benefit that HMRC holds.");
      expect(receiptPuts()).toHaveLength(0);
    });

    test.each([
      ["a null end date", { customerAddedStateBenefits: [{ ...HELD, endDate: null }] }],
      ["no list of HMRC's own beside it", { stateBenefits: null, customerAddedStateBenefits: [HELD] }],
    ])("is refused when HMRC gives the same one with %s", async (_name, held) => {
      mockHmrcSuccess(mockFetch, held);
      const { status, body, methods } = await add();
      expect(methods).toEqual(["GET"]);
      expect(status).toBe(422);
      expect(body.responseBody.code).toBe("STATE_BENEFIT_ALREADY_HELD");
    });

    test.each([
      ["two empty lists", { stateBenefits: [], customerAddedStateBenefits: [] }],
      ["two null lists", { stateBenefits: null, customerAddedStateBenefits: null }],
      ["no lists", {}],
      ["null", null],
      ["one with no start date", { customerAddedStateBenefits: [{ benefitType: HELD.benefitType, benefitId: BENEFIT_ID }] }],
    ])("goes to HMRC when HMRC's list is %s", async (_name, held) => {
      mockHmrcSuccess(mockFetch, held);
      mockHmrcSuccess(mockFetch, ADD.hmrcAnswer);
      const { status, methods } = await add();
      expect(methods).toEqual(["GET", "POST"]);
      expect(status).toBe(200);
    });

    test("names both dates of one that ended", async () => {
      mockHmrcSuccess(mockFetch, { customerAddedStateBenefits: [{ ...HELD, endDate: "2025-08-31" }] });
      const { status, body } = await add({ endDate: "2025-08-31" });
      expect(status).toBe(422);
      expect(body.message).toContain("Jobseeker's Allowance, 1 May 2025 to 31 August 2025,");
    });

    test.each([
      ["another start date", { ...HELD, startDate: "2025-06-01" }],
      ["an end date that this one has not", { ...HELD, endDate: "2025-08-31" }],
      ["another type", { ...HELD, benefitType: "incapacityBenefit" }],
    ])("goes to HMRC when it holds one with %s", async (_name, held) => {
      mockHmrcSuccess(mockFetch, { customerAddedStateBenefits: [held] });
      mockHmrcSuccess(mockFetch, ADD.hmrcAnswer);
      const { status, methods } = await add();
      expect(methods).toEqual(["GET", "POST"]);
      expect(status).toBe(200);
    });

    test.each([
      ["answers the read with a fault", () => mockHmrcError(mockFetch, 500, {})],
      ["cannot take the read", () => mockHmrcError(mockFetch, 503, {})],
      ["limits the read and the second try of it", () => [1, 2].forEach(() => mockHmrcError(mockFetch, 429, {}))],
      ["does not answer the read", () => mockFetch.mockRejectedValueOnce(new Error("socket hang up"))],
    ])("is not sent when HMRC %s", async (_name, answer) => {
      answer();
      const { status, body, methods } = await add();
      expect(new Set(methods)).toEqual(new Set(["GET"]));
      expect(status).toBe(503);
      expect(body.code).toBe("STATE_BENEFITS_NOT_READ");
      expect(body.message).toContain("nothing was sent");
      expect(receiptPuts()).toHaveLength(0);
    });

    test("is not sent when HMRC refuses the read, and the answer carries HMRC's code", async () => {
      mockHmrcError(mockFetch, 403, { code: "CLIENT_OR_AGENT_NOT_AUTHORISED", message: "Not authorised" });
      const { status, body, methods } = await add();
      expect(methods).toEqual(["GET"]);
      expect(status).toBe(403);
      expect(JSON.stringify(body)).toContain("CLIENT_OR_AGENT_NOT_AUTHORISED");
    });
  });

  test("a 422 from HMRC comes back as a 422 carrying HMRC's code", async () => {
    mockHmrcError(mockFetch, 422, {
      code: "RULE_REQUEST_CANNOT_BE_FULFILLED",
      message: "Custom (will vary in production depending on the actual error)",
    });
    const response = await pensionReliefsGet.ingestHandler(buildEvent(CASES[0]));
    expect(response.statusCode).toBe(422);
    expect(JSON.parse(response.body).responseBody.code).toBe("RULE_REQUEST_CANNOT_BE_FULFILLED");
  });

  test("a 400 from HMRC comes back as a 400", async () => {
    mockHmrcError(mockFetch, 400, { code: "RULE_TAX_YEAR_NOT_SUPPORTED", message: "Tax year not supported" });
    const response = await pensionReliefsGet.ingestHandler(buildEvent(CASES[0]));
    expect(response.statusCode).toBe(400);
  });

  test("a state benefit id that is not a UUID is refused", async () => {
    const response = await stateBenefitsDelete.ingestHandler(buildEvent(CASES[8], { fields: { benefitId: "12" } }));
    expect(response.statusCode).toBe(400);
    expect(hmrcCalls()).toHaveLength(0);
  });

  test("a pension reliefs save with no amount is refused", async () => {
    const response = await pensionReliefsPut.ingestHandler(buildEvent(CASES[1], { fields: { pensionReliefs: {} } }));
    expect(response.statusCode).toBe(400);
    expect(hmrcCalls()).toHaveLength(0);
  });

  test("returns 202 when x-wait-time-ms is 0", async () => {
    const response = await giftAidGet.ingestHandler(buildEvent(CASES[3], { headers: { "x-wait-time-ms": "0" } }));
    expect(response.statusCode).toBe(202);
  });

  test("a GET carries the sandbox test scenario from its query string", async () => {
    mockHmrcAnswer(CASES[0]);
    await pensionReliefsGet.ingestHandler(buildEvent(CASES[0], { fields: { "Gov-Test-Scenario": "STATEFUL" } }));
    expect(hmrcCalls()[0][1].headers["Gov-Test-Scenario"]).toBe("STATEFUL");
  });

  test("the route answers 404 where the activity is not listed", async () => {
    const environmentName = process.env.ENVIRONMENT_NAME;
    process.env.ENVIRONMENT_NAME = "prod";
    try {
      const response = await giftAidGet.ingestHandler(buildEvent(CASES[3]));
      expect(response.statusCode).toBe(404);
      expect(hmrcCalls()).toHaveLength(0);
    } finally {
      process.env.ENVIRONMENT_NAME = environmentName;
    }
  });

  test("an income summary needs a known type of business and a business id", async () => {
    const response = await incomeSummaryGet.ingestHandler(
      buildEvent(CASES[13], { fields: { typeOfBusiness: "partnership", businessId: "123" } }),
    );
    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).message).toMatch(/typeOfBusiness|businessId/);
    expect(hmrcCalls()).toHaveLength(0);
  });

  test("a HEAD request warms the Lambda without calling HMRC", async () => {
    const event = buildEvent(CASES[0]);
    event.requestContext.http.method = "HEAD";
    const response = await pensionReliefsGet.ingestHandler(event);
    expect(response.statusCode).toBe(200);
    expect(hmrcCalls()).toHaveLength(0);
  });
});
