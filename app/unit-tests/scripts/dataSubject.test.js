// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/dataSubject.test.js

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createRequest, findUser, forgetRequest, parameterName, readRequest } from "../../../scripts/data-subject.js";
import { deleteUserData } from "../../../scripts/delete-user-data.js";
import { printErased } from "../../../scripts/erasures-since.js";
import { exportUserData } from "../../../scripts/export-user-data.js";
import { parseS3Uri } from "../../../scripts/lib/privateBucket.js";
import { maskInLog } from "../../../scripts/lib/publicLog.js";

const REQUEST = { environmentName: "ci", requestId: "0123456789abcdef" };
const EMAIL = "person@example.com";
const SUB = "11111111-2222-3333-4444-555555555555";
const HASHED_SUB = "a1".repeat(32);

const clientThatAnswers = (answer = () => ({})) => ({ send: vi.fn(async (command) => answer(command)) });
const inputsOf = (client) => client.send.mock.calls.map(([command]) => command.input);

let stdout;
let stderr;

beforeEach(() => {
  stdout = "";
  stderr = "";
  vi.spyOn(process.stdout, "write").mockImplementation((text) => Boolean((stdout += text)));
  vi.spyOn(process.stderr, "write").mockImplementation((text) => Boolean((stderr += text)));
  vi.spyOn(console, "log").mockImplementation((...text) => (stdout += `${text.join(" ")}\n`));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const inGitHubActions = () => vi.stubEnv("GITHUB_ACTIONS", "true");
const onALaptop = () => vi.stubEnv("GITHUB_ACTIONS", "");

describe("a request", () => {
  test("is an encrypted parameter that expires after a day, outside the paths that other roles read", async () => {
    const ssm = clientThatAnswers();
    const now = Date.parse("2026-01-01T00:00:00.000Z");
    const id = await createRequest({ ssm, environmentName: "ci", kind: "email", value: ` ${EMAIL}\n`, now });

    const [input] = inputsOf(ssm);
    expect(input).toMatchObject({ Name: `/data-subject-requests/ci/${id}/email`, Value: EMAIL, Type: "SecureString", Tier: "Advanced" });
    expect(input.Overwrite).toBeUndefined();
    expect(JSON.parse(input.Policies)).toEqual([
      { Type: "Expiration", Version: "1.0", Attributes: { Timestamp: "2026-01-02T00:00:00.000Z" } },
    ]);
  });

  test("refuses an address that could change the Cognito filter, and an id that the script did not print", async () => {
    const ssm = clientThatAnswers();
    for (const value of ['a"@example.com', "a\\@example.com", "no-address", ""]) {
      await expect(createRequest({ ssm, environmentName: "ci", kind: "email", value })).rejects.toThrow("not a valid email");
    }
    expect(() => parameterName("ci", EMAIL, "email")).toThrow("not one that data-subject.js request printed");
    expect(() => parameterName("dev", REQUEST.requestId, "email")).toThrow("ci or prod");
    expect(ssm.send).not.toHaveBeenCalled();
  });

  test("masks its value as soon as it is read, and prints nothing else", async () => {
    inGitHubActions();
    const ssm = clientThatAnswers(() => ({ Parameter: { Value: EMAIL } }));
    expect(await readRequest({ ssm, ...REQUEST, kind: "email" })).toBe(EMAIL);
    expect(stdout).toBe(`::add-mask::${EMAIL}\n`);
    expect(inputsOf(ssm)).toEqual([{ Name: "/data-subject-requests/ci/0123456789abcdef/email", WithDecryption: true }]);
  });

  test("says that it is used or expired when its parameter is gone", async () => {
    const ssm = clientThatAnswers(() => {
      throw Object.assign(new Error("gone"), { name: "ParameterNotFound" });
    });
    await expect(readRequest({ ssm, ...REQUEST, kind: "email" })).rejects.toThrow("The request holds no email");
  });

  test("is deleted whole, or by one kind", async () => {
    const ssm = clientThatAnswers();
    await forgetRequest({ ssm, ...REQUEST });
    await forgetRequest({ ssm, ...REQUEST, kinds: ["hashed-sub"] });
    const path = "/data-subject-requests/ci/0123456789abcdef";
    expect(inputsOf(ssm)).toEqual([{ Names: [`${path}/email`, `${path}/hashed-sub`] }, { Names: [`${path}/hashed-sub`] }]);
  });
});

describe("the user of a request", () => {
  const user = (Username) => ({
    Username,
    Attributes: [
      { Name: "sub", Value: SUB },
      { Name: "email", Value: "Person@example.com" },
    ],
  });

  test("is masked by username, sub and address", async () => {
    inGitHubActions();
    const cognito = clientThatAnswers(() => ({ Users: [user("google_123")] }));
    expect(await findUser({ cognito, userPoolId: "pool", email: EMAIL })).toEqual({ username: "google_123", sub: SUB });
    expect(stdout.trim().split("\n")).toEqual(["::add-mask::google_123", `::add-mask::${SUB}`, "::add-mask::Person@example.com"]);
    expect(inputsOf(cognito)).toEqual([{ UserPoolId: "pool", Filter: `email = "${EMAIL}"` }]);
  });

  test.each([
    ["none", []],
    ["two", [user("one"), user("two")]],
  ])("is exactly one: %s is refused, and the refusal names nobody", async (_, Users) => {
    const cognito = clientThatAnswers(() => ({ Users }));
    const error = await findUser({ cognito, userPoolId: "pool", email: EMAIL }).catch((thrown) => thrown);
    expect(error.message).toBe(`Expected one user with the email of the request, found ${Users.length}`);
  });
});

describe("what the scripts print about a person", () => {
  const nothing = async () => [];
  const lookups = {
    docClient: clientThatAnswers(() => ({ Items: [] })),
    lookupSubscriptionIds: nothing,
    lookupRedemptionCodes: nothing,
    lookupFamilyEmailKeys: nothing,
  };
  const erase = (jsonOutput) => deleteUserData({ environmentName: "ci", hashedSubs: [HASHED_SUB], jsonOutput, ...lookups });

  test("holds no hashed sub in GitHub Actions, in a line or in the JSON summary", async () => {
    inGitHubActions();
    await erase(false);
    await erase(true);
    await exportUserData("ci", [HASHED_SUB], { ...lookups, to: "s3://bucket/key.json", s3Client: clientThatAnswers() });
    expect(stdout).toContain("Hashed subs: [hidden]");
    expect(stdout).toContain('"[hidden]"');
    expect(stdout).not.toContain(HASHED_SUB);
  });

  test("names the hashed sub on a laptop", async () => {
    onALaptop();
    await erase(false);
    expect(stdout).toContain(`Hashed subs: ${HASHED_SUB}`);
  });

  test("masks each erased person through stderr, and stdout keeps the list for its caller", () => {
    inGitHubActions();
    printErased([HASHED_SUB]);
    expect(stderr).toBe(`::add-mask::${HASHED_SUB}\n`);
    expect(stdout).toBe(`${HASHED_SUB}\n`);
  });

  test("a mask carries the runner's escapes, and a laptop prints none", () => {
    inGitHubActions();
    maskInLog("a%b@example.com");
    expect(stdout).toBe("::add-mask::a%25b@example.com\n");
    onALaptop();
    maskInLog(EMAIL);
    expect(stdout).not.toContain(EMAIL);
  });
});

describe("the export of a person's data", () => {
  const docClient = clientThatAnswers(() => ({ Items: [] }));
  const lookups = { docClient, lookupRedemptionCodes: async () => [], lookupFamilyEmailKeys: async () => [] };

  test("goes to the object that --to names", async () => {
    const s3Client = clientThatAnswers();
    const to = "s3://bucket/user-data-exports/x.json";
    expect(await exportUserData("ci", [HASHED_SUB], { ...lookups, to, s3Client })).toBe(to);
    const [input] = inputsOf(s3Client);
    expect(input).toMatchObject({ Bucket: "bucket", Key: "user-data-exports/x.json" });
    expect(JSON.parse(input.Body).hashedSubs).toEqual([HASHED_SUB]);
  });

  test("needs a bucket in GitHub Actions, and stops before it reads the data", async () => {
    inGitHubActions();
    docClient.send.mockClear();
    await expect(exportUserData("ci", [HASHED_SUB], lookups)).rejects.toThrow("name it with --to");
    expect(docClient.send).not.toHaveBeenCalled();
  });

  test("refuses a --to that names no object", () => {
    for (const uri of ["bucket/key", "s3://bucket", "s3://bucket/"]) expect(() => parseS3Uri(uri)).toThrow("--to takes");
  });
});
