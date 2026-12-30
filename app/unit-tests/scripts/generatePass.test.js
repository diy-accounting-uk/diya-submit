// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/generatePass.test.js

import { describe, test, expect, beforeEach, afterEach } from "vitest";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { _clearOperatorsCache } from "@app/lib/operators.js";
import { operatorRestrictionProblem } from "../../../scripts/generate-pass.js";

const SCRIPT = path.resolve("scripts/generate-pass.js");

describe("generate-pass.js operator restriction", () => {
  let originalOperatorEmails;
  beforeEach(() => {
    originalOperatorEmails = process.env.OPERATOR_EMAILS;
    process.env.OPERATOR_EMAILS = "operator@example.com";
    _clearOperatorsCache();
  });
  afterEach(() => {
    process.env.OPERATOR_EMAILS = originalOperatorEmails;
    _clearOperatorsCache();
  });

  test("an operator pass restricted to an operator's email may be created", async () => {
    expect(await operatorRestrictionProblem("operator", "operator@example.com")).toBeNull();
  });

  test.each([
    ["an email that is not an operator's", "someone@example.com"],
    ["no email", null],
  ])("an operator pass restricted to %s is refused", async (_label, email) => {
    expect(await operatorRestrictionProblem("operator", email)).toBe(
      "A pass for the bundle 'operator' must be restricted to an operator's email (--email)",
    );
  });

  test("a pass for another bundle needs no operator email", async () => {
    expect(await operatorRestrictionProblem("invited-guest", "someone@example.com")).toBeNull();
  });
});

// Answers DynamoDB and S3 on one port. It keeps each stored pass and each object.
function startAwsStub(answer = () => null) {
  const codes = [];
  const objects = new Map();
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks);
      const isPutItem = request.headers["x-amz-target"]?.endsWith(".PutItem");
      const code = isPutItem ? JSON.parse(body).Item.code.S : undefined;
      if (code) codes.push(code);
      const refusal = answer({ isPutItem, code, url: request.url, passes: codes.length });
      if (refusal) {
        response.writeHead(400, { "content-type": isPutItem ? "application/x-amz-json-1.0" : "application/xml" });
        response.end(refusal);
        return;
      }
      if (!isPutItem) objects.set(request.url.split("?")[0], body);
      response.writeHead(200, { "content-type": "application/x-amz-json-1.0" });
      response.end(isPutItem ? "{}" : "");
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, codes, objects, endpoint: `http://127.0.0.1:${server.address().port}` }));
  });
}

function runScript(args, { endpoint, inGitHubActions = true, cwd }) {
  const env = {
    PATH: process.env.PATH,
    HOME: cwd,
    AWS_ACCESS_KEY_ID: "test",
    AWS_SECRET_ACCESS_KEY: "test",
    AWS_REGION: "eu-west-2",
    AWS_ENDPOINT_URL: endpoint,
    ...(inGitHubActions ? { GITHUB_ACTIONS: "true" } : {}),
  };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd, env });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("close", (status) => resolve({ status, output }));
  });
}

describe("generate-pass.js destination", () => {
  const BUCKET_FOLDER = "s3://bucket/generated-passes/1/1";
  let cwd;
  let stub;

  beforeEach(() => {
    cwd = mkdtempSync(path.join(tmpdir(), "generate-pass-"));
  });
  afterEach(() => {
    stub.server.close();
    rmSync(cwd, { recursive: true });
  });

  function expectNoCode(output) {
    expect(stub.codes.length).toBeGreaterThan(0);
    for (const code of stub.codes) expect(output).not.toContain(code);
    expect(output).not.toContain("pass.html");
  }

  test("with --to, the codes are in the bucket alone", async () => {
    stub = await startAwsStub();
    const args = ["day-guest-pass", "prod", "--quantity", "2", "--notes", "for a reader", "--to", BUCKET_FOLDER];
    const { status, output } = await runScript(args, { ...stub, cwd });

    expect({ status, output }).toEqual({
      status: 0,
      output: "=== Generating 2 day-guest-pass pass(es) for prod ===\nGenerated 2 day-guest-pass pass(es) for prod\n",
    });
    expectNoCode(output);
    expect(readdirSync(cwd)).toEqual([]);
    expect([...stub.objects.keys()].toSorted()).toEqual(
      ["pass-1-annotated.svg", "pass-1.png", "pass-2-annotated.svg", "pass-2.png", "passes-output.json"].map(
        (name) => `/bucket/generated-passes/1/1/${name}`,
      ),
    );
    const details = JSON.parse(stub.objects.get("/bucket/generated-passes/1/1/passes-output.json"));
    expect(details.map(({ code, url }) => ({ code, url }))).toEqual(
      stub.codes.map((code) => ({ code, url: `https://submit.diyaccounting.co.uk/pass.html?pass=${code}` })),
    );
  }, 30_000);

  test("with --to, a failed write to the table names no code", async () => {
    stub = await startAwsStub(({ isPutItem, code }) =>
      isPutItem ? JSON.stringify({ __type: "ValidationException", message: `bad item pass#${code}` }) : null,
    );
    const { status, output } = await runScript(["day-guest-pass", "prod", "--to", BUCKET_FOLDER], { ...stub, cwd });

    expect(status).toBe(1);
    expect(output).toContain("ERROR: ValidationException (HTTP 400) after 0 of 1 pass(es)");
    expectNoCode(output);
  }, 30_000);

  test("with --to, a failed write to the bucket names no code", async () => {
    const refusal = () => `<Error><Code>AccessDenied</Code><Message>no write of ${stub.codes[0]}</Message></Error>`;
    stub = await startAwsStub(({ isPutItem, passes }) => (!isPutItem && passes > 0 ? refusal() : null));
    const { status, output } = await runScript(["day-guest-pass", "prod", "--to", BUCKET_FOLDER], { ...stub, cwd });

    expect(status).toBe(1);
    expect(output).toContain("ERROR: AccessDenied (HTTP 400) after 1 of 1 pass(es)");
    expectNoCode(output);
  }, 30_000);

  test("a bucket that refuses the write stops the run before a pass is made", async () => {
    stub = await startAwsStub(({ isPutItem }) => (isPutItem ? null : "<Error><Code>AccessDenied</Code></Error>"));
    const { status } = await runScript(["day-guest-pass", "prod", "--to", BUCKET_FOLDER], { ...stub, cwd });

    expect(status).toBe(1);
    expect(stub.codes).toEqual([]);
  }, 30_000);

  test.each([
    ["a prod pass with no --to", ["day-guest-pass", "prod", "--qr"], "name it with --to"],
    ["a --to with no folder", ["day-guest-pass", "ci", "--to", ""], "--to takes s3://"],
    ["a --to with no value", ["day-guest-pass", "ci", "--to"], "--to takes s3://"],
  ])("in GitHub Actions, %s makes no pass", async (_label, args, message) => {
    stub = await startAwsStub();
    const { status, output } = await runScript(args, { ...stub, cwd });

    expect(status).toBe(1);
    expect(output).toContain(message);
    expect(stub.codes).toEqual([]);
  });

  test.each([
    ["on a laptop, a prod pass", { environment: "prod", inGitHubActions: false }],
    ["in GitHub Actions, a ci pass", { environment: "ci", inGitHubActions: true }],
  ])(
    "%s with no --to prints its code",
    async (_label, { environment, inGitHubActions }) => {
      stub = await startAwsStub();
      const { status, output } = await runScript(["day-guest-test-pass", environment, "--qr"], { ...stub, cwd, inGitHubActions });

      expect(status).toBe(0);
      expect(output).toContain(`Code:        ${stub.codes[0]}`);
      expect(JSON.parse(readFileSync(path.join(cwd, "passes-output.json"), "utf8"))[0].code).toBe(stub.codes[0]);
      expect(readdirSync(path.join(cwd, "qr-codes")).toSorted()).toEqual([`qr-${stub.codes[0]}-annotated.svg`, `qr-${stub.codes[0]}.png`]);
    },
    30_000,
  );
});
