// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/functions/companiesHouseAccountsPostClients.test.js
import { describe, test, beforeEach, expect, vi } from "vitest";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { buildLambdaEvent } from "@app/test-helpers/eventBuilders.js";
import { setupTestEnv, parseResponseBody } from "@app/test-helpers/mockHelpers.js";
import { buildAccountsBody, buildSmallCompanyBody } from "@app/test-helpers/companiesHouseAccountsBodies.js";

const mockSend = vi.fn();

vi.mock("@aws-sdk/lib-dynamodb", () => {
  class QueryCommand {
    constructor(input) {
      this.input = input;
    }
  }
  return {
    DynamoDBDocumentClient: { from: () => ({ send: mockSend }) },
    QueryCommand,
    PutCommand: class {
      constructor(input) {
        this.input = input;
      }
    },
    DeleteCommand: class {
      constructor(input) {
        this.input = input;
      }
    },
    GetCommand: class {
      constructor(input) {
        this.input = input;
      }
    },
    UpdateCommand: class {
      constructor(input) {
        this.input = input;
      }
    },
  };
});

vi.mock("@aws-sdk/client-dynamodb", () => ({
  DynamoDBClient: class {
    constructor() {}
  },
}));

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

const mockTakeCodesEntry = vi.fn();
const mockTakeCodesEntryForClient = vi.fn();
vi.mock("@app/data/dynamoDbCodesEntryRepository.js", () => ({
  takeCodesEntry: (...args) => mockTakeCodesEntry(...args),
  takeCodesEntryForClient: (...args) => mockTakeCodesEntryForClient(...args),
}));
vi.mock("@app/lib/codesSeal.js", () => ({
  openCodes: async () => ({ companyAuthCode: "ABC123", personalCodes: [] }),
  sealFor: async () => "v1.sealed-filer",
}));

const mockBuildMicroEntityAccounts = vi.fn();
vi.mock("@app/services/microEntityAccountsIxbrl.js", async (importOriginal) => ({
  ...(await importOriginal()),
  buildMicroEntityAccounts: (...args) => mockBuildMicroEntityAccounts(...args),
}));

const mockBuildAccountsSubmission = vi.fn();
const mockAllocateSubmissionNumber = vi.fn();
const mockResolvePresenterCredentials = vi.fn();
const mockPostToGateway = vi.fn();
const mockParseGatewayResponse = vi.fn();
vi.mock("@app/services/companiesHouseXmlGateway.js", async (importOriginal) => ({
  gatewayRequestNotDelivered: (await importOriginal()).gatewayRequestNotDelivered,
  hashPresenterCredential: vi.fn((value) => `hashed-${value}`),
  buildAccountsSubmission: (...args) => mockBuildAccountsSubmission(...args),
  buildStatusRequest: vi.fn(),
  parseGatewayResponse: (...args) => mockParseGatewayResponse(...args),
  allocateSubmissionNumber: (...args) => mockAllocateSubmissionNumber(...args),
  postToGateway: (...args) => mockPostToGateway(...args),
  resolvePresenterCredentials: (...args) => mockResolvePresenterCredentials(...args),
}));

const mockGetReceipt = vi.fn();
vi.mock("@app/data/dynamoDbReceiptRepository.js", async (importOriginal) => ({
  ...(await importOriginal()),
  getReceipt: (...args) => mockGetReceipt(...args),
}));

const mockFilingHistory = vi.fn();
vi.mock("@app/services/companiesHouseApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  companiesHouseFilingHistory: (...args) => mockFilingHistory(...args),
}));

function accountsHistory(...madeUpDates) {
  const items = madeUpDates.map((madeUpDate) => ({ type: "AA", description_values: { made_up_date: madeUpDate } }));
  return { ok: true, status: 200, data: { items, totalCount: items.length, truncated: false } };
}

// The security state table behind the lookups' limits: the stop a Companies House 429 sets, and
// each account's counter, which here never reaches its share.
const mockStopValue = vi.fn(async () => undefined);
const mockPutCachedValue = vi.fn(async () => {});
vi.mock("@app/data/dynamoDbSecurityStateRepository.js", async (importOriginal) => ({
  ...(await importOriginal()),
  incrementRateCounter: async () => 1,
  getCachedValue: (...args) => mockStopValue(...args),
  putCachedValue: (...args) => mockPutCachedValue(...args),
}));

const mockGetCompanyProfile = vi.fn();
vi.mock("@app/functions/companies-house/companiesHouseCompanyGet.js", () => ({
  getCompanyProfile: (...args) => mockGetCompanyProfile(...args),
}));

import { ingestHandler as companiesHouseAccountsPostHandler } from "@app/functions/companies-house/companiesHouseAccountsPost.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

function buildEvent({ body = buildAccountsBody(), headers = {}, authorizer, method = "POST" } = {}) {
  const options = {
    method,
    path: "/api/v1/companies-house/accounts",
    body,
    headers: { Authorization: "Bearer test-cognito-token", ...headers },
  };
  if (authorizer !== undefined) options.authorizer = authorizer;
  return buildLambdaEvent(options);
}

describe("companiesHouseAccountsPost client-scoped requests", () => {
  const CLIENT_TABLE = "test-practice-clients-table";

  function mockPracticeAndClient(clientItem) {
    mockSend.mockImplementation(async (cmd) => {
      const lib = await import("@aws-sdk/lib-dynamodb");
      if (cmd instanceof lib.QueryCommand) {
        return { Items: [{ bundleId: "resident-tax-agent", subscriptionStatus: "active", tokensGranted: "unlimited" }], Count: 1 };
      }
      if (cmd instanceof lib.GetCommand) {
        if (cmd.input?.TableName === CLIENT_TABLE) {
          return { Item: clientItem };
        }
        return { Item: null };
      }
      return {};
    });
  }

  beforeEach(() => {
    delete process.env.COMPANIES_HOUSE_GATEWAY_TEST;
    Object.assign(
      process.env,
      setupTestEnv({
        COMPANIES_HOUSE_XMLGW_URI: "https://xmlgw.companieshouse.gov.uk/v1-0/xmlgw/Gateway",
        COMPANIES_HOUSE_ACCOUNTS_ASYNC_REQUESTS_TABLE_NAME: "test-companies-house-accounts-async-requests-table",
        COMPANIES_HOUSE_PACKAGE_REFERENCE: "0012",
        ENVIRONMENT_NAME: "test",
        PRACTICE_CLIENTS_DYNAMODB_TABLE_NAME: CLIENT_TABLE,
      }),
    );
    vi.clearAllMocks();
    mockStopValue.mockResolvedValue(undefined);
    // The register shows a company incorporated on the default body's period start, with no accounts filed.
    mockGetCompanyProfile.mockResolvedValue({ profile: { jurisdiction: "england-wales", dateOfCreation: "2025-01-01" } });
    mockEventBridgeSend.mockResolvedValue({});
    mockBuildMicroEntityAccounts.mockReturnValue('<?xml version="1.0"?><html>fake ixbrl</html>');
    mockAllocateSubmissionNumber.mockResolvedValue("00001A");
    mockResolvePresenterCredentials.mockResolvedValue({ presenterId: "presenter-id", presenterCode: "presenter-code" });
    mockBuildAccountsSubmission.mockReturnValue("<GovTalkMessage>submission</GovTalkMessage>");
    mockPostToGateway.mockResolvedValue({ ok: true, status: 200, data: "<GovTalkMessage>ack</GovTalkMessage>", headers: {}, duration: 1 });
    mockParseGatewayResponse.mockReturnValue({ errors: [], statuses: [], gatewayTimestamp: "2026-01-15T10:00:00Z", pollInterval: 1 });
  });

  test("asks for the company number of a client that has none, and sends nothing", async () => {
    mockPracticeAndClient({
      clientId: "c1",
      identifiers: {},
      authorisations: { "CH-ACCOUNTS": { status: "authorised" } },
      archivedAt: null,
    });

    const body = buildAccountsBody({ clientId: "c1" });
    delete body.companyNumber;
    const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).message).toContain("The client has no company number");
    expect(mockPostToGateway).not.toHaveBeenCalled();
  });

  test("resolves the company number from the client row when the client is present and authorised", async () => {
    mockPracticeAndClient({
      clientId: "c1",
      identifiers: { companyNumber: "00000099" },
      authorisations: { "CH-ACCOUNTS": { status: "authorised" } },
      archivedAt: null,
    });

    const body = buildAccountsBody({ clientId: "c1" });
    delete body.companyNumber;
    const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));

    expect(response.statusCode).toBe(201);
    const [generatorInput] = mockBuildMicroEntityAccounts.mock.calls[0];
    expect(generatorInput.companyNumber).toBe("00000099");
    const [submissionArgs] = mockBuildAccountsSubmission.mock.calls[0];
    expect(submissionArgs.companyNumber).toBe("00000099");
  });

  test("checks a client's revised accounts with no receipt against the client's company, whatever company the body names", async () => {
    delete process.env.COMPANIES_HOUSE_GATEWAY_TEST;
    mockPracticeAndClient({
      clientId: "c1",
      identifiers: { companyNumber: "00000099" },
      authorisations: { "CH-ACCOUNTS": { status: "authorised" } },
      archivedAt: null,
    });
    // The company the body names holds accounts for the period; the client's company holds none.
    mockFilingHistory.mockImplementation(async (companyNumber) => accountsHistory(...(companyNumber === "00000001" ? ["2025-12-31"] : [])));
    const revision = {
      originalDateOfApproval: "2026-01-10",
      nonCompliance: "The turnover was understated.",
      amendments: "Turnover is restated.",
    };

    const response = await companiesHouseAccountsPostHandler(
      buildEvent({ body: buildAccountsBody({ clientId: "c1", companyNumber: "00000001", revision }) }),
    );

    expect(mockFilingHistory).toHaveBeenCalledWith("00000099", { category: "accounts" });
    expect(mockFilingHistory).not.toHaveBeenCalledWith("00000001", expect.anything());
    expect(response.statusCode).toBe(400);
    expect(parseResponseBody(response)).toMatchObject({ reason: "revision-period-not-on-register", companyNumber: "00000099" });
    expect(mockPostToGateway).not.toHaveBeenCalled();
  });

  test("keeps the client id on the pending request, so the receipt of an accepted filing is the client's", async () => {
    mockPracticeAndClient({
      clientId: "c1",
      identifiers: { companyNumber: "00000099" },
      authorisations: { "CH-ACCOUNTS": { status: "authorised" } },
      archivedAt: null,
    });
    const body = buildAccountsBody({ clientId: "c1" });
    delete body.companyNumber;

    const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));

    expect(response.statusCode).toBe(201);
    const lib = await import("@aws-sdk/lib-dynamodb");
    const pending = mockSend.mock.calls
      .map(([cmd]) => cmd)
      .find((cmd) => cmd instanceof lib.UpdateCommand && cmd.input.ExpressionAttributeValues?.[":status"] === "pending");
    expect(pending.input.ExpressionAttributeValues[":data"].clientId).toBe("c1");
  });

  test("keeps no client id on the pending request of the practice's own filing", async () => {
    const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildAccountsBody() }));

    expect(response.statusCode).toBe(201);
    const lib = await import("@aws-sdk/lib-dynamodb");
    const pending = mockSend.mock.calls
      .map(([cmd]) => cmd)
      .find((cmd) => cmd instanceof lib.UpdateCommand && cmd.input.ExpressionAttributeValues?.[":status"] === "pending");
    expect(pending.input.ExpressionAttributeValues[":data"]).not.toHaveProperty("clientId");
  });

  test("returns 403 JSON when the client is present but not authorised for Companies House filing", async () => {
    mockPracticeAndClient({
      clientId: "c1",
      identifiers: { companyNumber: "00000099" },
      authorisations: {},
      archivedAt: null,
    });

    const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildAccountsBody({ clientId: "c1" }) }));

    expect(response.statusCode).toBe(403);
    const body = parseResponseBody(response);
    expect(body.code).toBe("client-not-authorised");
    expect(mockPostToGateway).not.toHaveBeenCalled();
  });

  describe("authorisation by a codes entry", () => {
    const unauthorisedClient = {
      clientId: "c1",
      identifiers: { companyNumber: "00000099" },
      authorisations: {},
      archivedAt: null,
    };

    function fileWithEntry(overrides = {}) {
      const body = buildAccountsBody({ clientId: "c1", codesEntryId: "entry-1", ...overrides });
      delete body.companyNumber;
      delete body.companyAuthCode;
      return companiesHouseAccountsPostHandler(buildEvent({ body }));
    }

    beforeEach(() => {
      mockTakeCodesEntry.mockResolvedValue(null);
      mockTakeCodesEntryForClient.mockResolvedValue(null);
    });

    test("accepts a client without the CH-ACCOUNTS key when the batch entry holds that client's codes", async () => {
      mockPracticeAndClient(unauthorisedClient);
      mockTakeCodesEntryForClient.mockResolvedValue({ kind: "accounts", directors: [], sealed: "sealed" });

      const response = await fileWithEntry();

      expect(response.statusCode).toBe(201);
      expect(mockTakeCodesEntryForClient).toHaveBeenCalledWith("entry-1", expect.any(String), "c1");
      expect(mockBuildAccountsSubmission.mock.calls[0][0].companyNumber).toBe("00000099");
      expect(mockPostToGateway).toHaveBeenCalled();
    });

    test("accepts a client without the CH-ACCOUNTS key when a single entry was minted for the client's company", async () => {
      mockPracticeAndClient(unauthorisedClient);
      mockTakeCodesEntry.mockResolvedValue({ kind: "accounts", companyNumber: "00000099", directors: [], sealed: "sealed" });

      const response = await fileWithEntry();

      expect(response.statusCode).toBe(201);
    });

    test("refuses a client without the CH-ACCOUNTS key when the request carries no codes entry", async () => {
      mockPracticeAndClient(unauthorisedClient);

      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildAccountsBody({ clientId: "c1" }) }));

      expect(response.statusCode).toBe(403);
      expect(parseResponseBody(response).code).toBe("client-not-authorised");
      expect(mockTakeCodesEntry).not.toHaveBeenCalled();
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses an entry that is unknown, expired, consumed or another user's", async () => {
      mockPracticeAndClient(unauthorisedClient);

      const response = await fileWithEntry();

      expect(response.statusCode).toBe(400);
      expect(JSON.stringify(parseResponseBody(response))).toContain("codesEntryId names no entry");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses an entry whose kind is not accounts", async () => {
      mockPracticeAndClient(unauthorisedClient);
      mockTakeCodesEntryForClient.mockResolvedValue({ kind: "confirmation-statement-data", directors: [], sealed: "sealed" });

      const response = await fileWithEntry();

      expect(response.statusCode).toBe(400);
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses a single entry minted for another company number", async () => {
      mockPracticeAndClient(unauthorisedClient);
      mockTakeCodesEntry.mockResolvedValue({ kind: "accounts", companyNumber: "00000100", directors: [], sealed: "sealed" });

      const response = await fileWithEntry();

      expect(response.statusCode).toBe(400);
      expect(JSON.stringify(parseResponseBody(response))).toContain("another company number");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses a single entry when the client row names no company number", async () => {
      mockPracticeAndClient({ ...unauthorisedClient, identifiers: {} });
      mockTakeCodesEntry.mockResolvedValue({ kind: "accounts", companyNumber: "00000099", directors: [], sealed: "sealed" });

      const response = await fileWithEntry();

      expect(response.statusCode).toBe(400);
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses codes sent in the body together with a codes entry", async () => {
      mockPracticeAndClient(unauthorisedClient);

      const response = await companiesHouseAccountsPostHandler(
        buildEvent({ body: buildAccountsBody({ clientId: "c1", codesEntryId: "entry-1" }) }),
      );

      expect(response.statusCode).toBe(400);
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });
  });

  test("returns 403 JSON for a client id belonging to another practice", async () => {
    mockPracticeAndClient(null);

    const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildAccountsBody({ clientId: "not-mine" }) }));

    expect(response.statusCode).toBe(403);
    const body = parseResponseBody(response);
    expect(body.code).toBe("CLIENT_NOT_FOUND");
    expect(mockPostToGateway).not.toHaveBeenCalled();
  });

  test("uses the body companyNumber as before when no clientId is given", async () => {
    mockSend.mockImplementation(async (cmd) => {
      const lib = await import("@aws-sdk/lib-dynamodb");
      if (cmd instanceof lib.QueryCommand)
        return { Items: [{ bundleId: "resident-pro", subscriptionStatus: "active", tokensGranted: 100, tokensConsumed: 0 }], Count: 1 };
      return {};
    });

    const response = await companiesHouseAccountsPostHandler(buildEvent());

    expect(response.statusCode).toBe(201);
    const [generatorInput] = mockBuildMicroEntityAccounts.mock.calls[0];
    expect(generatorInput.companyNumber).toBe("00000001");
  });

  describe("the token balance", () => {
    const JOINT_FILING_ID = "7d1c0f0e-5a3b-4c8e-9f21-0a6b3c9d4e11";
    function holdBundle(bundle) {
      mockSend.mockImplementation(async (cmd) => {
        const lib = await import("@aws-sdk/lib-dynamodb");
        if (cmd instanceof lib.QueryCommand) return { Items: [{ subscriptionStatus: "active", ...bundle }], Count: 1 };
        return {};
      });
    }

    test("refuses with 403 tokens_exhausted and sends nothing when no token is left", async () => {
      holdBundle({ bundleId: "resident-pro", tokensGranted: 100, tokensConsumed: 100 });
      const response = await companiesHouseAccountsPostHandler(buildEvent());
      expect(response.statusCode).toBe(403);
      expect(parseResponseBody(response)).toMatchObject({ message: "Token limit reached", reason: "tokens_exhausted", tokensRemaining: 0 });
      expect(mockPostToGateway).not.toHaveBeenCalled();
      expect(mockAllocateSubmissionNumber).not.toHaveBeenCalled();
    });

    test("refuses a small company filing the same way", async () => {
      holdBundle({ bundleId: "resident-pro", tokensGranted: 100, tokensConsumed: 100 });
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildSmallCompanyBody() }));
      expect(response.statusCode).toBe(403);
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("sends the filing when one token is left", async () => {
      holdBundle({ bundleId: "resident-pro", tokensGranted: 100, tokensConsumed: 99 });
      const response = await companiesHouseAccountsPostHandler(buildEvent());
      expect(response.statusCode).toBe(201);
    });

    test("refuses a joint filing with one token left, charges nothing and sends nothing", async () => {
      holdBundle({ bundleId: "resident-pro", tokensGranted: 100, tokensConsumed: 99 });
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildAccountsBody({ jointFilingId: JOINT_FILING_ID }) }));
      expect(response.statusCode).toBe(403);
      expect(parseResponseBody(response)).toMatchObject({ reason: "tokens_exhausted", tokensRemaining: 1, tokenCost: 2 });
      expect(mockPostToGateway).not.toHaveBeenCalled();
      expect(mockAllocateSubmissionNumber).not.toHaveBeenCalled();
    });

    test("sends a joint filing when two tokens are left", async () => {
      holdBundle({ bundleId: "resident-pro", tokensGranted: 100, tokensConsumed: 98 });
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildAccountsBody({ jointFilingId: JOINT_FILING_ID }) }));
      expect(response.statusCode).toBe(201);
    });

    test("sends the filing for an unlimited grant whatever it has consumed", async () => {
      holdBundle({ bundleId: "resident-tax-agent", tokensGranted: "unlimited", tokensConsumed: 5000 });
      const response = await companiesHouseAccountsPostHandler(buildEvent());
      expect(response.statusCode).toBe(201);
    });
  });

  describe("small company filings", () => {
    test("builds the small company document and submits it, never calling the micro-entity builder", async () => {
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildSmallCompanyBody() }));
      expect(response.statusCode).toBe(201);
      expect(mockBuildMicroEntityAccounts).not.toHaveBeenCalled();
      const [submissionArgs] = mockBuildAccountsSubmission.mock.calls[0];
      expect(submissionArgs.ixbrl).toContain('name="core:TurnoverRevenue"');
      expect(submissionArgs.ixbrl).toContain("subject to the small companies regime");
      expect(submissionArgs.ixbrl).toContain('name="bus:DescriptionPrincipalActivities"');
      expect(submissionArgs.companyNumber).toBe("00000001");
    });

    test("filleting writes the section 444(5A) statement and drops the profit and loss account", async () => {
      const body = buildSmallCompanyBody({}, { filleted: true });
      body.smallCompany.balanceSheet = buildSmallCompanyBody().smallCompany.balanceSheet;
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));
      expect(response.statusCode).toBe(201);
      const [submissionArgs] = mockBuildAccountsSubmission.mock.calls[0];
      expect(submissionArgs.ixbrl).toContain("section 444(5A)");
      expect(submissionArgs.ixbrl).not.toContain('name="core:TurnoverRevenue"');
      expect(submissionArgs.ixbrl).not.toContain('name="direp:DirectorSigningDirectorsReport"');
    });

    test("filing is full accounts when filleted is not given", async () => {
      await companiesHouseAccountsPostHandler(buildEvent({ body: buildSmallCompanyBody() }));
      const [submissionArgs] = mockBuildAccountsSubmission.mock.calls[0];
      expect(submissionArgs.ixbrl).not.toContain("section 444(5A)");
    });

    test("comparatives render when supplied", async () => {
      const body = buildSmallCompanyBody();
      delete body.smallCompany.dateOfIncorporation;
      body.smallCompany.balanceSheet.priorYear = { ...body.smallCompany.balanceSheet.currentYear };
      body.smallCompany.profitAndLoss.priorYear = { ...body.smallCompany.profitAndLoss.currentYear };
      await companiesHouseAccountsPostHandler(buildEvent({ body }));
      const [submissionArgs] = mockBuildAccountsSubmission.mock.calls[0];
      expect(submissionArgs.ixbrl).toContain('contextRef="y2024"');
      expect(submissionArgs.ixbrl).toContain('contextRef="e2024"');
      expect(submissionArgs.ixbrl).not.toContain("bus:DateFormationOrIncorporation");
    });

    test("refuses accounts that are not the company's first and leave out the prior year's balance sheet", async () => {
      const body = buildSmallCompanyBody();
      delete body.smallCompany.dateOfIncorporation;
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));
      expect(response.statusCode).toBe(400);
      expect(JSON.stringify(parseResponseBody(response))).toContain("smallCompany.balanceSheet.priorYear is required");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses one year of small company accounts when the register holds accounts filed before", async () => {
      mockGetCompanyProfile.mockResolvedValue({
        profile: { dateOfCreation: "2025-01-01", accountsLastPeriodStart: "2024-01-01", accountsLastPeriodEnd: "2024-12-31" },
      });
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildSmallCompanyBody() }));
      expect(response.statusCode).toBe(400);
      expect(JSON.stringify(parseResponseBody(response))).toContain("must show the prior year");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses first accounts that do not start on the day of incorporation, or that carry a prior year", async () => {
      const late = buildSmallCompanyBody();
      late.smallCompany.dateOfIncorporation = "2024-06-01";
      const lateAnswer = JSON.stringify(parseResponseBody(await companiesHouseAccountsPostHandler(buildEvent({ body: late }))));
      expect(lateAnswer).toContain("smallCompany.dateOfIncorporation must equal periodStart");
      const withPrior = buildSmallCompanyBody();
      withPrior.smallCompany.balanceSheet.priorYear = { ...withPrior.smallCompany.balanceSheet.currentYear };
      const priorAnswer = JSON.stringify(parseResponseBody(await companiesHouseAccountsPostHandler(buildEvent({ body: withPrior }))));
      expect(priorAnswer).toContain("which have no preceding year");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses first accounts for a company the register shows has filed accounts before", async () => {
      mockGetCompanyProfile.mockResolvedValue({
        profile: { dateOfCreation: "2025-01-01", accountsLastPeriodStart: "2024-01-01", accountsLastPeriodEnd: "2024-12-31" },
      });
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildSmallCompanyBody() }));
      expect(response.statusCode).toBe(400);
      expect(JSON.stringify(parseResponseBody(response))).toContain("Companies House does not hold these as the company's first accounts");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses first accounts when the register's last accounts give only their end, and it is before the period", async () => {
      mockGetCompanyProfile.mockResolvedValue({ profile: { dateOfCreation: "2025-01-01", accountsLastPeriodEnd: "2024-12-31" } });
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildSmallCompanyBody() }));
      expect(response.statusCode).toBe(400);
      expect(JSON.stringify(parseResponseBody(response))).toContain("Companies House does not hold these as the company's first accounts");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("refuses first accounts whose period does not start on the date of incorporation in the register", async () => {
      mockGetCompanyProfile.mockResolvedValue({ profile: { dateOfCreation: "2015-03-01" } });
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildSmallCompanyBody() }));
      expect(response.statusCode).toBe(400);
      expect(JSON.stringify(parseResponseBody(response))).toContain("Companies House does not hold these as the company's first accounts");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("rejects a balance sheet whose capital and reserves differ from net assets", async () => {
      const body = buildSmallCompanyBody();
      body.smallCompany.balanceSheet.currentYear.capitalAndReserves = 1;
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));
      expect(response.statusCode).toBe(400);
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("rejects a profit and loss account that does not add up", async () => {
      const body = buildSmallCompanyBody();
      body.smallCompany.profitAndLoss.currentYear.profit = 1;
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));
      expect(response.statusCode).toBe(400);
      expect(parseResponseBody(response).message).toContain("profit must equal profitBeforeTax less tax");
    });

    test("rejects a fixed asset note whose net book value differs from fixed assets", async () => {
      const body = buildSmallCompanyBody({}, {});
      body.smallCompany.fixedAssetNote = {
        computerEquipment: {
          costAtStart: 500,
          additions: 0,
          disposals: 0,
          depreciationAtStart: 0,
          depreciationCharge: 0,
          depreciationOnDisposals: 0,
        },
      };
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));
      expect(response.statusCode).toBe(400);
      expect(parseResponseBody(response).message).toContain("fixedAssetNote net book value");
    });

    test("rejects a missing principal activity, no directors and an unaccepted regime statement", async () => {
      const body = buildSmallCompanyBody();
      body.smallCompany.principalActivity = "";
      body.smallCompany.directors = [];
      body.statementsAccepted.smallCompaniesRegime = false;
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));
      expect(response.statusCode).toBe(400);
      const message = parseResponseBody(response).message;
      expect(message).toContain("smallCompany.principalActivity");
      expect(message).toContain("smallCompany.directors");
      expect(message).toContain("smallCompaniesRegime");
    });

    test("answers 400 and sends nothing when the approving director of filleted accounts is number 41", async () => {
      const body = buildSmallCompanyBody();
      body.smallCompany.filleted = true;
      body.smallCompany.directors = [...Array.from({ length: 40 }, (_, index) => `Director Number ${index + 1}`), body.director.name];
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));
      expect(response.statusCode).toBe(400);
      expect(parseResponseBody(response).message).toContain("at number 41, and the accounts can name only the first 40");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("rejects a dormant flag combined with a small company filing", async () => {
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body: buildSmallCompanyBody({ dormant: true }) }));
      expect(response.statusCode).toBe(400);
      expect(parseResponseBody(response).message).toContain("dormant cannot be combined with smallCompany");
    });

    test("refuses a small company filing with no going concern answer, and sends nothing", async () => {
      const body = buildSmallCompanyBody({}, {});
      delete body.smallCompany.goingConcernBasis;
      const response = await companiesHouseAccountsPostHandler(buildEvent({ body }));
      expect(response.statusCode).toBe(400);
      expect(parseResponseBody(response).message).toContain("Missing or invalid smallCompany.goingConcernBasis");
      expect(mockPostToGateway).not.toHaveBeenCalled();
    });

    test("files small company accounts that state the material uncertainty in the director's words", async () => {
      const body = buildSmallCompanyBody();
      body.smallCompany.goingConcernBasis = "material-uncertainty";
      body.smallCompany.goingConcernStatement = " The bank facility ends in March. ";
      await companiesHouseAccountsPostHandler(buildEvent({ body }));
      const [submission] = mockBuildAccountsSubmission.mock.calls[0];
      expect(submission.ixbrl).toContain("may cast significant doubt on the company's ability to continue as a going concern:");
      expect(submission.ixbrl).toMatch(
        /name="core:DescriptionWhyEntityNotGoing-concernOrUncertaintiesOverGoing-concernStatus" contextRef="[^"]+">The bank facility ends in March\.</,
      );
    });

    test("a micro-entity filing still goes through the micro-entity builder", async () => {
      await companiesHouseAccountsPostHandler(buildEvent());
      expect(mockBuildMicroEntityAccounts).toHaveBeenCalledTimes(1);
    });
  });
});
