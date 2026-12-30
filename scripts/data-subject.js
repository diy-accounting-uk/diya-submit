#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability OPS-227 Hand a person's address to a workflow with a request id
// - **Use when:** a workflow must act for one person (an export, an erasure, a pass for one email), and it needs the person's address or hashed sub.
// - **Does:** data-subject.js request asks for the address on the laptop, writes it to an encrypted Parameter Store parameter that expires after one day, and prints a random request id. The workflow takes the id as its input. It then reads the parameter, masks the value in its log, finds the Cognito user, and deletes the parameter at the end.
// - **Run:** `. ./scripts/aws-use-submit-profile.sh <ci|prod>`, then `node scripts/data-subject.js request <ci|prod>`, or `node scripts/data-subject.js request <ci|prod> hashed-sub`
// - **Entry:** `scripts/data-subject.js:createRequest`
// - **Files:** scripts/data-subject.js, scripts/lib/publicLog.js, app/unit-tests/scripts/dataSubject.test.js, app/unit-tests/personalDataWorkflows.test.js
// - **Keywords:** data subject request, request id, person's address, parameter store, mask, public log, workflow input
// - **Related:** OPS-40, OPS-41, BILL-11
// @end-capability

/**
 * Usage, on the laptop with the environment's AWS profile:
 *   node scripts/data-subject.js request <environment-name> [email | hashed-sub]
 *
 * Usage, in a workflow:
 *   node scripts/data-subject.js read <environment-name> <request-id> <email | hashed-sub>
 *   node scripts/data-subject.js find-user <environment-name> <request-id> [--keep-hashed-sub]
 *   node scripts/data-subject.js delete-user <environment-name> <request-id>
 *   node scripts/data-subject.js forget <environment-name> <request-id> [email | hashed-sub]
 *
 * read writes the value to GITHUB_OUTPUT under its kind. find-user reads the email, finds the one
 * Cognito user that has it and writes the user's hashed sub to GITHUB_OUTPUT. --keep-hashed-sub also
 * writes it to the request, for a later job: a job output cannot carry a masked value.
 * delete-user deletes the Cognito user. forget deletes the request's parameters.
 */

import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { maskInLog } from "./lib/publicLog.js";

const REQUEST_LIFETIME_MS = 24 * 60 * 60 * 1000;
const REQUEST_ID = /^[0-9a-f]{16}$/;
const KINDS = {
  // No quote or backslash: the address goes into a quoted Cognito filter.
  "email": /^[^\s@"\\]+@[^\s@"\\]+$/,
  "hashed-sub": /^[0-9a-f]{64}$/,
};
const WORKFLOWS = {
  "email": [
    "export-user-data.yml -f environment-name=<env> -f request-id=<id> -f confirm=true",
    "delete-user-data-by-email.yml -f environment-name=<env> -f request-id=<id> -f confirm=<true|false>",
    "generate-pass.yml -f environment=<env> -f request-id=<id> -f pass-type=<pass type>",
  ],
  "hashed-sub": ["delete-user-data.yml -f environment-name=<env> -f request-id=<id> -f confirm=<true|false>"],
};

/**
 * The parameter that holds one value of a request. The path is outside /submit/<env>/, which the
 * alarm triage role and the test roles can read.
 */
export function parameterName(environmentName, requestId, kind) {
  if (!["ci", "prod"].includes(environmentName)) throw new Error("The environment is ci or prod");
  if (!REQUEST_ID.test(requestId)) throw new Error("The request id is not one that data-subject.js request printed");
  if (!Object.hasOwn(KINDS, kind)) throw new Error("A request holds an email or a hashed-sub");
  return `/data-subject-requests/${environmentName}/${requestId}/${kind}`;
}

function checked(kind, value) {
  const trimmed = value.trim();
  if (!KINDS[kind].test(trimmed)) throw new Error(`The value is not a valid ${kind}`);
  return trimmed;
}

async function putValue({ ssm, environmentName, requestId, kind, value, now = Date.now() }) {
  const { PutParameterCommand } = await import("@aws-sdk/client-ssm");
  const expiry = { Type: "Expiration", Version: "1.0", Attributes: { Timestamp: new Date(now + REQUEST_LIFETIME_MS).toISOString() } };
  await ssm.send(
    new PutParameterCommand({
      Name: parameterName(environmentName, requestId, kind),
      Value: value,
      Type: "SecureString",
      // Only the advanced tier has an expiry.
      Tier: "Advanced",
      Policies: JSON.stringify([expiry]),
    }),
  );
}

/** Writes the value to a new request and answers the request's id. */
export async function createRequest({ ssm, environmentName, kind, value, requestId = randomBytes(8).toString("hex"), now }) {
  await putValue({ ssm, environmentName, requestId, kind, value: checked(kind, value), now });
  return requestId;
}

/** Reads one value of a request, and masks it before it answers. */
export async function readRequest({ ssm, environmentName, requestId, kind }) {
  const { GetParameterCommand } = await import("@aws-sdk/client-ssm");
  let value;
  try {
    const { Parameter } = await ssm.send(
      new GetParameterCommand({ Name: parameterName(environmentName, requestId, kind), WithDecryption: true }),
    );
    value = Parameter.Value;
  } catch (error) {
    if (error?.name !== "ParameterNotFound") throw error;
    throw new Error(`The request holds no ${kind}: a run used it already, it expired, or it is in another environment`);
  }
  maskInLog(value);
  return checked(kind, value);
}

export async function forgetRequest({ ssm, environmentName, requestId, kinds = Object.keys(KINDS) }) {
  const { DeleteParametersCommand } = await import("@aws-sdk/client-ssm");
  await ssm.send(new DeleteParametersCommand({ Names: kinds.map((kind) => parameterName(environmentName, requestId, kind)) }));
}

/** The one Cognito user that has the email, for every sign-in provider. It masks what names the user. */
export async function findUser({ cognito, userPoolId, email }) {
  const { ListUsersCommand } = await import("@aws-sdk/client-cognito-identity-provider");
  const { Users: users = [] } = await cognito.send(new ListUsersCommand({ UserPoolId: userPoolId, Filter: `email = "${email}"` }));
  for (const { Username, Attributes = [] } of users) {
    maskInLog(Username);
    for (const { Name, Value } of Attributes) if (["sub", "email"].includes(Name)) maskInLog(Value);
  }
  if (users.length !== 1) throw new Error(`Expected one user with the email of the request, found ${users.length}`);
  const [{ Username: username, Attributes: attributes }] = users;
  return { username, sub: attributes.find(({ Name }) => Name === "sub").Value };
}

async function hashedSubOf(sub) {
  const { initializeSalt, hashSub } = await import("../app/services/subHasher.js");
  await initializeSalt();
  const hashedSub = hashSub(sub);
  maskInLog(hashedSub);
  return hashedSub;
}

async function readUserPoolId(environmentName, region) {
  const { CloudFormationClient, DescribeStacksCommand } = await import("@aws-sdk/client-cloudformation");
  const StackName = `${environmentName}-env-IdentityStack`;
  const { Stacks } = await new CloudFormationClient({ region }).send(new DescribeStacksCommand({ StackName }));
  const output = Stacks?.[0]?.Outputs?.find(({ OutputKey }) => OutputKey === "UserPoolId");
  if (!output) throw new Error(`${StackName} has no UserPoolId output`);
  return output.OutputValue;
}

function writeOutput(name, value) {
  appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

async function ask(question) {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await prompt.question(question);
  } finally {
    prompt.close();
  }
}

async function userOfRequest(clients, request) {
  const email = await readRequest({ ...clients, ...request, kind: "email" });
  const userPoolId = await readUserPoolId(request.environmentName, clients.region);
  return { userPoolId, ...(await findUser({ cognito: clients.cognito, userPoolId, email })) };
}

async function main([command, environmentName, ...rest]) {
  const region = process.env.AWS_REGION || "eu-west-2";
  const { SSMClient } = await import("@aws-sdk/client-ssm");
  const { CognitoIdentityProviderClient } = await import("@aws-sdk/client-cognito-identity-provider");
  const clients = { region, ssm: new SSMClient({ region }), cognito: new CognitoIdentityProviderClient({ region }) };
  const [requestId, ...options] = rest;
  const request = { environmentName, requestId };
  process.env.ENVIRONMENT_NAME = environmentName;

  if (command === "request") {
    const kind = rest[0] ?? "email";
    if (!Object.hasOwn(KINDS, kind)) throw new Error("A request holds an email or a hashed-sub");
    const id = await createRequest({ ...clients, environmentName, kind, value: await ask(`The person's ${kind}: `) });
    console.log(`Request id: ${id}`);
    console.log("One run uses the request, and it expires after a day. Start one of these:");
    for (const workflow of WORKFLOWS[kind]) {
      console.log(`  gh workflow run -R diy-accounting-uk/diya-submit ${workflow.replace("<env>", environmentName).replace("<id>", id)}`);
    }
  } else if (command === "read") {
    writeOutput(options[0], await readRequest({ ...clients, ...request, kind: options[0] }));
    console.log("Read the value of the request");
  } else if (command === "find-user") {
    const { sub } = await userOfRequest(clients, request);
    const hashedSub = await hashedSubOf(sub);
    writeOutput("hashed-sub", hashedSub);
    if (options.includes("--keep-hashed-sub")) await putValue({ ...clients, ...request, kind: "hashed-sub", value: hashedSub });
    console.log("Found the user of the request");
  } else if (command === "delete-user") {
    const { AdminDeleteUserCommand } = await import("@aws-sdk/client-cognito-identity-provider");
    const { userPoolId, username } = await userOfRequest(clients, request);
    await clients.cognito.send(new AdminDeleteUserCommand({ UserPoolId: userPoolId, Username: username }));
    console.log("Deleted the Cognito user of the request");
  } else if (command === "forget") {
    await forgetRequest({ ...clients, ...request, kinds: options.length ? options : undefined });
    console.log("Deleted the parameters of the request");
  } else {
    throw new Error("The command is request, read, find-user, delete-user or forget");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`data-subject failed: ${error.message}`);
    process.exit(1);
  });
}
