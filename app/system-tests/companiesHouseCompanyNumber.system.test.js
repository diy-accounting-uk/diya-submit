// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/system-tests/companiesHouseCompanyNumber.system.test.js
// Filings for companies whose number has letters, through the real routes to the HTTP simulator and back to the receipt,
// against local Dynalite tables.

import { describe, test, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { dotenvConfigIfNotBlank } from "../lib/env.js";
import { startSimulator } from "../http-simulator/index.js";
import { registerCompany } from "../http-simulator/fixtures/register.js";
import { SIMULATOR_PRESENTER_ID, SIMULATOR_PRESENTER_CODE } from "../http-simulator/scenarios/accounts-filing.js";
import { buildLambdaEvent } from "../test-helpers/eventBuilders.js";
import { buildAccountsBody } from "../test-helpers/companiesHouseAccountsBodies.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const USER = "company-number-system-user";
vi.mock("@app/services/bundleManagement.js", async (importOriginal) => ({
  ...(await importOriginal()),
  enforceBundles: async () => ({ userSub: USER }),
}));
const tokens = vi.hoisted(() => ({ asked: 0, charged: 0 }));
vi.mock("@app/services/tokenEnforcement.js", async (importOriginal) => ({
  ...(await importOriginal()),
  refuseWhenOutOfTokens: async () => {
    tokens.asked += 1;
  },
  chargeTokenOnSuccess: async () => {
    tokens.charged += 1;
    return { charged: true };
  },
}));
const sent = vi.hoisted(() => []);
vi.mock("@app/services/companiesHouseSend.js", async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    sendXmlToCompaniesHouse: (...args) => {
      sent.push(args);
      return original.sendXmlToCompaniesHouse(...args);
    },
  };
});

let simulator;
let stopDynalite;
let post;
let poll;
let getReceipt;

const answerOf = async (handler, body, pathParameters = {}) => {
  const response = await handler(buildLambdaEvent({ method: "POST", body, pathParameters }));
  return { status: response.statusCode, body: JSON.parse(response.body) };
};

beforeAll(async () => {
  const { ensureConfiguredTablesExist } = await import("../bin/dynamodb.js");
  const { default: dynalite } = await import("dynalite");
  const server = dynalite({ createTableMs: 0 });
  await new Promise((resolve, reject) => server.listen(0, "127.0.0.1", (error) => (error ? reject(error) : resolve())));
  stopDynalite = () => server.close();
  const endpoint = `http://127.0.0.1:${server.address().port}`;
  simulator = await startSimulator({ port: 0 });
  Object.assign(process.env, {
    AWS_REGION: process.env.AWS_REGION || "us-east-1",
    AWS_ACCESS_KEY_ID: "dummy",
    AWS_SECRET_ACCESS_KEY: "dummy",
    AWS_ENDPOINT_URL: endpoint,
    AWS_ENDPOINT_URL_DYNAMODB: endpoint,
    COMPANIES_HOUSE_BASE_URI: simulator.baseUrl,
    COMPANIES_HOUSE_API_KEY: "simulator-companies-house-key",
    COMPANIES_HOUSE_XMLGW_URI: `${simulator.baseUrl}/v1-0/xmlgw/Gateway`,
    COMPANIES_HOUSE_PRESENTER_ID: SIMULATOR_PRESENTER_ID,
    COMPANIES_HOUSE_PRESENTER_CODE: SIMULATOR_PRESENTER_CODE,
    COMPANIES_HOUSE_PACKAGE_REFERENCE: "0012",
    COMPANIES_HOUSE_GATEWAY_TEST: "false",
  });
  delete process.env.ACTIVITY_BUS_NAME;
  delete process.env.COMPANIES_HOUSE_API_KEY_ARN;
  delete process.env.COMPANIES_HOUSE_PRESENTER_ID_ARN;
  delete process.env.COMPANIES_HOUSE_PRESENTER_CODE_ARN;
  await ensureConfiguredTablesExist(endpoint);

  const { initializeSalt } = await import("../services/subHasher.js");
  await initializeSalt();
  const functions = "../functions/companies-house";
  post = {
    accounts: (await import(`${functions}/companiesHouseAccountsPost.js`)).ingestHandler,
    filingData: (await import(`${functions}/companiesHouseFilingDataPost.js`)).ingestHandler,
    confirmationStatement: (await import(`${functions}/companiesHouseConfirmationStatementPost.js`)).ingestHandler,
    changeOfName: (await import(`${functions}/companiesHouseChangeOfNamePost.js`)).ingestHandler,
  };
  poll = (await import(`${functions}/companiesHouseAccountsGet.js`)).ingestHandler;
  ({ getReceipt } = await import("../data/dynamoDbReceiptRepository.js"));
});

afterAll(async () => {
  if (simulator) await simulator.stop();
  stopDynalite?.();
});

beforeEach(() => {
  sent.length = 0;
  Object.assign(tokens, { asked: 0, charged: 0 });
});

async function pollToTheEnd(submissionNumber) {
  for (let tries = 0; tries < 6; tries += 1) {
    const response = await poll(buildLambdaEvent({ method: "GET", pathParameters: { submissionNumber } }));
    const body = JSON.parse(response.body);
    if (body.statusCode !== "PENDING") return body;
  }
  throw new Error("Companies House did not decide the filing");
}

describe("a company whose number has letters files with Companies House", () => {
  test.each(["SC000001", "NI000001", "00000001"])(
    "the accounts of %s reach their receipt, which keeps the whole number",
    async (companyNumber) => {
      const { name } = registerCompany(companyNumber);
      const filed = await answerOf(post.accounts, buildAccountsBody({ companyNumber, companyName: name }));
      expect(filed.body).toMatchObject({ submissionNumber: expect.any(String) });
      expect(filed.status).toBe(201);

      const status = await pollToTheEnd(filed.body.submissionNumber);
      expect(status).toMatchObject({ statusCode: "ACCEPT", companyNumber });
      const receipt = await getReceipt(USER, status.receiptId);
      expect(receipt.companyNumber).toBe(companyNumber);
      expect(receipt.filedDocument).toMatch(new RegExp(`<xbrli:identifier scheme="http://www.companieshouse.gov.uk/">${companyNumber}<`));
      expect(tokens.charged).toBe(1);
    },
  );

  const DIRECTORS = [{ forename: "Catriona", surname: "Macleod", dob: "1980-04-12", personalCode: "ABCDE123456" }];
  const SIGNED = { companyNumber: "SL000001", companyName: "GLENMORE PARTNERS LP", companyAuthCode: "AB12CD", dateSigned: "2026-06-30" };
  test.each([
    ["accounts", () => buildAccountsBody(SIGNED), {}],
    ["filingData", () => ({ ...SIGNED, madeUpDate: "2026-06-30" }), { companyNumber: SIGNED.companyNumber }],
    [
      "confirmationStatement",
      () => ({
        ...SIGNED,
        reviewDate: "2026-06-30",
        lawfulPurposeStatementAccepted: true,
        stateConfirmationAccepted: true,
        directors: DIRECTORS,
      }),
      {},
    ],
    [
      "changeOfName",
      () => ({ ...SIGNED, method: "resolution", noticeGiven: true, proposedName: "GLENMORE TRADING LIMITED", meetingDate: "2026-06-20" }),
      {},
    ],
  ])(
    "%s of a kind of company that the gateway does not take is refused, with nothing sent and no token asked for",
    async (route, body, path) => {
      const refused = await answerOf(post[route], body(), path);
      expect(refused).toMatchObject({ status: 400, body: { reason: "company-kind-not-taken-from-software", companyNumber: "SL000001" } });
      expect(sent).toEqual([]);
      expect(tokens).toEqual({ asked: 0, charged: 0 });
    },
  );
});
