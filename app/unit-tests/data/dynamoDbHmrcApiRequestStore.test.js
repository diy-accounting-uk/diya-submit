// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/dynamoDbHmrcApiRequestStore.test.js

import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { context } from "@app/lib/logger.js";
import { _setTestSalt, _clearSalt } from "@app/services/subHasher.js";

// Mocks for AWS SDK clients used via dynamic import in the implementation
const mockSend = vi.fn();

vi.mock("@aws-sdk/lib-dynamodb", () => {
  class PutCommand {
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
    UpdateCommand,
  };
});

vi.mock("@aws-sdk/client-dynamodb", () => {
  class DynamoDBClient {
    constructor(_config) {
      // no-op for tests
    }
  }
  return { DynamoDBClient };
});

describe("dynamoDbHmrcApiRequestStore", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv };
    context.enterWith(new Map());
    // Initialize salt for tests that use hashSub
    _setTestSalt("test-salt-for-unit-tests");
  });

  afterEach(() => {
    process.env = originalEnv;
    _clearSalt();
  });

  test("skips put when HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME is not set", async () => {
    // Arrange
    process.env.HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME = ""; // disabled
    const { putHmrcApiRequest } = await import("@app/data/dynamoDbHmrcApiRequestRepository.js");

    // Act
    await expect(
      putHmrcApiRequest("user-sub", {
        url: "https://example.test",
        httpRequest: { method: "POST", headers: {}, body: {} },
        httpResponse: { statusCode: 200, headers: {}, body: {} },
        duration: 10,
      }),
    ).resolves.toBeUndefined();
  });

  test("writes PutCommand when table name is configured", async () => {
    // Arrange
    process.env.HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME = "unit-test-hmrc-requests";
    process.env.AWS_REGION = process.env.AWS_REGION || "eu-west-2";
    const { putHmrcApiRequest } = await import("@app/data/dynamoDbHmrcApiRequestRepository.js");
    const { hashSub } = await import("@app/services/subHasher.js");

    const input = {
      url: "https://hmrc.example/api",
      httpRequest: { method: "POST", headers: { a: "b" }, body: { x: 1 } },
      httpResponse: { statusCode: 201, headers: { c: "d" }, body: { ok: true } },
      duration: 42,
    };

    await context.run(new Map(), async () => {
      // add request correlation data
      context.set("requestId", "req-123");
      context.set("amznTraceId", "Root=1-abc");
      context.set("traceparent", "00-8f3c...-01");

      // Capture the PutCommand input passed via mock send
      mockSend.mockImplementation(async (cmd) => {
        // mimic AWS client behaviour
        expect(cmd).toBeInstanceOf((await import("@aws-sdk/lib-dynamodb")).PutCommand);
        const expectedHashedSub = hashSub("user-sub");
        expect(cmd.input.TableName).toBe("unit-test-hmrc-requests");
        expect(cmd.input.Item.hashedSub).toBe(expectedHashedSub);
        expect(cmd.input.Item.requestId).toBe("req-123");
        expect(cmd.input.Item.url).toBe(input.url);
        expect(cmd.input.Item.method).toBe("POST");
        // duration and ttl should be numbers
        expect(typeof cmd.input.Item.duration).toBe("number");
        expect(typeof cmd.input.Item.ttl).toBe("number");
        return {};
      });

      // Act
      await putHmrcApiRequest("user-sub", input);
    });

    // Assert
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  test.each([
    ["synthetic-local@test.diyaccounting.co.uk", 2],
    ["someone@example.com", 28],
  ])("a request signed in as %s expires after %i days", async (email, days) => {
    process.env.HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME = "unit-test-hmrc-requests";
    process.env.AWS_REGION = process.env.AWS_REGION || "eu-west-2";
    const { putHmrcApiRequest } = await import("@app/data/dynamoDbHmrcApiRequestRepository.js");
    let item;
    mockSend.mockImplementation(async (cmd) => {
      item = cmd.input.Item;
      return {};
    });

    await context.run(new Map(), async () => {
      context.set("userEmail", email);
      await putHmrcApiRequest(`sub-of-${email}`, {
        url: "https://hmrc.example/api",
        httpRequest: { method: "GET", headers: {}, body: {} },
        httpResponse: { statusCode: 200, headers: {}, body: {} },
        duration: 1,
      });
    });

    const span = item.ttl - Math.floor(new Date(item.createdAt).getTime() / 1000);
    expect(span).toBe(days * 86400);
  });

  test("masks sensitive data in httpRequest and httpResponse before storing", async () => {
    // Arrange
    process.env.HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME = "unit-test-hmrc-requests";
    process.env.AWS_REGION = process.env.AWS_REGION || "eu-west-2";
    const { putHmrcApiRequest } = await import("@app/data/dynamoDbHmrcApiRequestRepository.js");

    const input = {
      url: "https://test-api.service.hmrc.gov.uk/oauth/token",
      httpRequest: {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": "Bearer actualToken123",
        },
        body: {
          grant_type: "authorization_code",
          client_secret: "actualSecret123",
        },
      },
      httpResponse: {
        statusCode: 200,
        headers: {
          "Content-Type": "application/json",
        },
        body: {
          access_token: "actualAccessToken123",
          refresh_token: "actualRefreshToken123",
          expires_in: 14400,
          token_type: "Bearer",
        },
      },
      duration: 250,
    };

    await context.run(new Map(), async () => {
      context.set("requestId", "req-456");

      // Capture the PutCommand to verify masking
      mockSend.mockImplementation(async (cmd) => {
        const item = cmd.input.Item;

        // Verify Authorization header is masked
        expect(item.httpRequest.headers.Authorization).toBe("***MASKED***");
        expect(item.httpRequest.headers["Content-Type"]).toBe("application/json");

        // Verify client_secret in request body is masked
        expect(item.httpRequest.body.client_secret).toBe("***MASKED***");
        expect(item.httpRequest.body.grant_type).toBe("authorization_code");

        // Verify tokens in response body are masked
        expect(item.httpResponse.body.access_token).toBe("***MASKED***");
        expect(item.httpResponse.body.refresh_token).toBe("***MASKED***");
        expect(item.httpResponse.body.expires_in).toBe(14400);
        expect(item.httpResponse.body.token_type).toBe("Bearer");

        // Verify response headers are not masked
        expect(item.httpResponse.headers["Content-Type"]).toBe("application/json");

        return {};
      });

      // Act
      await putHmrcApiRequest("user-sub", input);
    });

    // Assert
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  test("masks hmrcTestPassword in nested test data", async () => {
    // Arrange
    process.env.HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME = "unit-test-hmrc-requests";
    process.env.AWS_REGION = process.env.AWS_REGION || "eu-west-2";
    const { putHmrcApiRequest } = await import("@app/data/dynamoDbHmrcApiRequestRepository.js");

    const input = {
      url: "https://test-api.service.hmrc.gov.uk/test/fraud-prevention-headers/validate",
      httpRequest: {
        method: "GET",
        headers: {
          "Accept": "application/vnd.hmrc.1.0+json",
          "Authorization": "Bearer testToken",
          "Gov-Client-Public-IP": "88.97.27.180",
        },
        body: {
          testData: {
            hmrcTestUsername: "869172854733",
            hmrcTestPassword: "actualTestPassword",
            hmrcTestVatNumber: "123456789",
          },
        },
      },
      httpResponse: {
        statusCode: 200,
        headers: {},
        body: { code: "VALID_HEADERS" },
      },
      duration: 150,
    };

    await context.run(new Map(), async () => {
      context.set("requestId", "req-789");

      // Capture the PutCommand to verify masking
      mockSend.mockImplementation(async (cmd) => {
        const item = cmd.input.Item;

        // Verify hmrcTestPassword in nested test data is masked
        expect(item.httpRequest.body.testData.hmrcTestPassword).toBe("***MASKED***");
        expect(item.httpRequest.body.testData.hmrcTestUsername).toBe("869172854733");
        expect(item.httpRequest.body.testData.hmrcTestVatNumber).toBe("123456789");

        // Verify Authorization header is masked
        expect(item.httpRequest.headers.Authorization).toBe("***MASKED***");
        expect(item.httpRequest.headers.Accept).toBe("application/vnd.hmrc.1.0+json");

        return {};
      });

      // Act
      await putHmrcApiRequest("user-sub", input);
    });

    // Assert
    expect(mockSend).toHaveBeenCalledTimes(1);
  });

  test("keeps HMRC's response code and masks code in the request", async () => {
    process.env.HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME = "unit-test-hmrc-requests";
    mockSend.mockReset();
    mockSend.mockResolvedValue({});
    const { putHmrcApiRequest } = await import("@app/data/dynamoDbHmrcApiRequestRepository.js");

    await putHmrcApiRequest("user-sub", {
      url: "https://api.service.hmrc.gov.uk/oauth/token",
      httpRequest: { method: "POST", headers: {}, body: { code: "oauth-authorization-code" } },
      httpResponse: { statusCode: 400, headers: {}, body: { code: "INVALID_REQUEST", access_token: "token123" } },
      duration: 1,
    });

    const { Item } = mockSend.mock.calls[0][0].input;
    expect(Item.httpResponse.body.code).toBe("INVALID_REQUEST");
    expect(Item.httpResponse.body.access_token).toBe("***MASKED***");
    expect(Item.httpRequest.body.code).toBe("***MASKED***");
  });

  describe("the address in the log lines", () => {
    const HOST = "https://test-api.service.hmrc.gov.uk";
    let lines;
    let write;
    beforeEach(() => {
      process.env.HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME = "unit-test-hmrc-requests";
      lines = [];
      write = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => lines.push(String(chunk)) > 0);
      mockSend.mockReset();
      mockSend.mockResolvedValue({});
    });
    afterEach(() => write.mockRestore());

    const loggedAddresses = () =>
      lines
        .map((line) => JSON.parse(line))
        .filter(({ source }) => source === "app/data/dynamoDbHmrcApiRequestRepository.js")
        .map(({ url }) => url);

    async function put(url) {
      const { putHmrcApiRequest } = await import("@app/data/dynamoDbHmrcApiRequestRepository.js");
      return putHmrcApiRequest("user-sub", {
        url,
        httpRequest: { method: "GET", headers: {}, body: {} },
        httpResponse: { statusCode: 200, headers: {}, body: {} },
        duration: 1,
      });
    }

    const FORMS = [
      ["a VAT number", "/organisations/vat/123456789/obligations", "/organisations/vat/{vrn}/obligations", ["123456789"]],
      [
        "a VAT number and a period",
        "/organisations/vat/123456789/returns/18A1",
        "/organisations/vat/{vrn}/returns/{periodKey}",
        ["123456789", "18A1"],
      ],
      [
        "a VAT number in the query",
        "/test/vat?vrn=123456789&from=2026-01-01",
        "/test/vat?vrn={vrn}&from={from}",
        ["123456789", "2026-01-01"],
      ],
      [
        "a National Insurance number",
        "/individuals/calculations/AA123456A/self-assessment/2025-26",
        "/individuals/calculations/{nino}/self-assessment/2025-26",
        ["AA123456A"],
      ],
      [
        "a National Insurance number in lower case",
        "/individuals/person/itsa-status/aa123456a/2025-26",
        "/individuals/person/itsa-status/{nino}/2025-26",
        ["aa123456a"],
      ],
      [
        "a National Insurance number and a business ID",
        "/individuals/losses/AA123456A/businesses/XAIS12345678901/loss-claims/2025-26",
        "/individuals/losses/{nino}/businesses/{businessId}/loss-claims/2025-26",
        ["AA123456A", "XAIS12345678901"],
      ],
      [
        "a National Insurance number and a property ID",
        "/individuals/business/property/foreign/AA123456A/details/P1234567890ABCD/2025-26",
        "/individuals/business/property/foreign/{nino}/details/{propertyId}/2025-26",
        ["AA123456A", "P1234567890ABCD"],
      ],
      ["an agent's reference number", "/agents/AARN1234567/invitations", "/agents/{arn}/invitations", ["AARN1234567"]],
    ];

    test.each(FORMS)("names %s, and the stored record keeps it", async (_what, address, logged, values) => {
      await put(`${HOST}${address}`);

      expect(loggedAddresses()).toEqual([`${HOST}${logged}`, `${HOST}${logged}`]);
      for (const value of values) expect(lines.join("")).not.toContain(value);
      expect(mockSend.mock.calls[0][0].input.Item.url).toBe(`${HOST}${address}`);
    });

    test.each(FORMS)("names %s when the record cannot be stored", async (_what, address, logged, values) => {
      mockSend.mockRejectedValue(new Error("the table did not answer"));

      await expect(put(`${HOST}${address}`)).rejects.toThrow("the table did not answer");

      expect(loggedAddresses()).toEqual([`${HOST}${logged}`, `${HOST}${logged}`]);
      for (const value of values) expect(lines.join("")).not.toContain(value);
    });
  });
});
