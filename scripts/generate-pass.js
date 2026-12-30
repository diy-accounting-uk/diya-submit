#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

//
// Generate a pass with assumed AWS credentials, locally or from the generate-pass.yml workflow.
// With --qr it also writes a QR code PNG and an annotated SVG per pass to qr-codes/ and the pass details to passes-output.json.
// With --to it writes those files to a private bucket, and prints the pass type and the count alone.
//
// Usage: node scripts/generate-pass.js [pass-type] [environment] [options]
// Example: node scripts/generate-pass.js day-guest-test-pass ci
//          node scripts/generate-pass.js invited-guest ci --email user@example.com
//          node scripts/generate-pass.js day-guest-pass prod --max-uses 5 --validity-period P30D
//          node scripts/generate-pass.js day-guest-pass ci --qr --quantity 3
//          node scripts/generate-pass.js day-guest-pass prod --to s3://<bucket>/generated-passes/<name>
//          node scripts/generate-pass.js                  (defaults: day-guest-test-pass, ci)
//
// In GitHub Actions the output, the QR codes and passes-output.json leave out the email, and a pass for
// an environment other than ci needs --to.
//
// Prerequisites: AWS SSO profile must be selected first:
//   . ./scripts/aws-use-submit-profile.sh ci (prod for a prod pass)
//
// Pass types (from submit.passes.toml):
//   day-guest-test-pass    - Day guest synthetic access (1 day, 1 use, testPass: true)
//   day-guest-pass         - Day guest production access (1 day, 1 use)
//   resident-pro-test-pass - Resident pro synthetic access (1 day, 1 use, testPass: true)
//   resident-pro-pass      - Resident pro production access (1 day, 1 use)
//   resident-tax-agent-test-pass - Resident tax agent synthetic access (1 day, 1 use, testPass: true)
//   resident-tax-agent-pass      - Resident tax agent production access (1 day, 1 use)
//   invited-guest          - Month-long access for invited users (1 month, 1 use, email required)
//   resident-guest         - Ongoing free access (unlimited, 1 use, email required)
//   resident-pro-comp      - Complimentary tax agent subscription (1 year, 1 use, email required)

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { parse as parseTOML } from "@iarna/toml";
import { generatePassQrCodeBuffer, generateAnnotatedPassQrCodeSvg, buildPassDetails } from "../app/lib/qrCodeGenerator.js";
import { passGrantsOnlyToOperators } from "../app/services/passGrantRule.js";
import { parseS3Uri, writeToBucket } from "./lib/privateBucket.js";
import { isPublicLog, shown } from "./lib/publicLog.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const QR_CODES_DIR = "qr-codes";

/**
 * Why a pass for this bundle cannot be restricted to this email, or null: a pass for the operator
 * bundle must be restricted to an operator's email (the operator list of ENVIRONMENT_NAME).
 * @param {string} bundleId
 * @param {string|null} email
 * @returns {Promise<string|null>}
 */
export async function operatorRestrictionProblem(bundleId, email) {
  if (!passGrantsOnlyToOperators(bundleId)) return null;
  const { isOperatorEmail } = await import("../app/lib/operators.js");
  if (email && (await isOperatorEmail(email))) return null;
  return `A pass for the bundle '${bundleId}' must be restricted to an operator's email (--email)`;
}

/**
 * Why a run may not write its passes where the arguments say, or null.
 * @param {string} environment
 * @param {string|null} to - the bucket folder of --to
 * @returns {string|null}
 */
export function destinationProblem(environment, to) {
  if (to !== null || !isPublicLog() || environment === "ci") return null;
  return `In GitHub Actions a pass for '${environment}' goes to a bucket: name it with --to`;
}

/** Writes each file to the bucket folder `to`, or to qr-codes/ and passes-output.json when it is null. */
function passFileWriter(to) {
  if (to !== null) {
    return {
      writeQrCode: (name, body, contentType) => writeToBucket(`${to}/${name}`, body, { contentType }),
      writeDetails: (details) => writeToBucket(`${to}/passes-output.json`, JSON.stringify(details, null, 2)),
    };
  }
  fs.mkdirSync(QR_CODES_DIR, { recursive: true });
  return {
    writeQrCode: async (name, body) => fs.writeFileSync(path.join(QR_CODES_DIR, name), body),
    writeDetails: async (details) => fs.writeFileSync("passes-output.json", JSON.stringify(details, null, 2)),
  };
}

// Parse CLI arguments
function parseArgs(args) {
  const result = {
    passType: "day-guest-test-pass",
    environment: "ci",
    email: null,
    maxUses: null,
    validityPeriod: null,
    quantity: 1,
    notes: null,
    qr: false,
    to: null,
    host: null,
    createdBy: null,
  };

  let positional = 0;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--email" && args[i + 1]) {
      result.email = args[++i];
    } else if (args[i] === "--max-uses" && args[i + 1]) {
      result.maxUses = parseInt(args[++i], 10);
    } else if (args[i] === "--validity-period" && args[i + 1]) {
      result.validityPeriod = args[++i];
    } else if (args[i] === "--quantity" && args[i + 1]) {
      result.quantity = parseInt(args[++i], 10);
    } else if (args[i] === "--notes" && args[i + 1]) {
      result.notes = args[++i];
    } else if (args[i] === "--host" && args[i + 1]) {
      result.host = args[++i];
    } else if (args[i] === "--created-by" && args[i + 1]) {
      result.createdBy = args[++i];
    } else if (args[i] === "--to") {
      result.to = args[++i] ?? "";
    } else if (args[i] === "--qr") {
      result.qr = true;
    } else if (args[i] === "--help" || args[i] === "-h") {
      printUsage();
      process.exit(0);
    } else if (!args[i].startsWith("--")) {
      if (positional === 0) result.passType = args[i];
      else if (positional === 1) result.environment = args[i];
      positional++;
    }
  }

  return result;
}

function printUsage() {
  console.log(`Usage: node scripts/generate-pass.js [pass-type] [environment] [options]

Positional arguments:
  pass-type         Pass type from submit.passes.toml (default: day-guest-test-pass)
  environment       Target environment name: ci, prod or a ci deployment name (default: ci)

Options:
  --email EMAIL           Restrict pass to this email address
  --max-uses N            Override default max uses
  --validity-period DUR   Override default validity (ISO 8601, e.g. P7D, P1M)
  --quantity N            Number of passes to generate (default: 1)
  --notes TEXT            Admin notes for this pass
  --qr                    Write QR codes to qr-codes/ and the pass details to passes-output.json
  --to S3_URI             Write the QR codes and the pass details to s3://<bucket>/<folder>, and print no code
  --host HOST             Host in the pass URL (default: submit.diyaccounting.co.uk for prod, <environment>-submit.diyaccounting.co.uk otherwise)
  --created-by TEXT       Creator recorded on the pass (default: local-script#<user>)
  --help, -h              Show this help

Prerequisites:
  . ./scripts/aws-use-submit-profile.sh ci (prod for a prod pass)`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const toBucket = args.to !== null;
  if (toBucket) parseS3Uri(args.to);
  // The application's log lines name each stored pass. The logger reads this when it is first imported.
  if (toBucket) process.env.LOG_TO_CONSOLE = "false";
  const problem = destinationProblem(args.environment, args.to);
  if (problem) throw new Error(problem);

  // Check AWS credentials
  if (!process.env.AWS_ACCESS_KEY_ID && !process.env.AWS_PROFILE) {
    console.error("ERROR: No AWS credentials found.");
    console.error(`Run: . ./scripts/aws-use-submit-profile.sh ${args.environment === "prod" ? "prod" : "ci"}`);
    process.exit(1);
  }

  // Read pass type configuration
  const passesConfig = parseTOML(fs.readFileSync(path.join(projectRoot, "submit.passes.toml"), "utf-8"));
  const passType = passesConfig.passTypes.find((p) => p.id === args.passType);
  if (!passType) {
    console.error(`ERROR: Unknown pass type: ${args.passType}`);
    console.error(`Available types: ${passesConfig.passTypes.map((p) => p.id).join(", ")}`);
    process.exit(1);
  }

  // Validate email requirement
  if (passType.requiresEmailRestriction && !args.email) {
    console.error(`ERROR: Pass type '${args.passType}' requires --email`);
    process.exit(1);
  }
  process.env.ENVIRONMENT_NAME = args.environment;
  const operatorProblem = await operatorRestrictionProblem(passType.bundleId, args.email);
  if (operatorProblem) {
    console.error(`ERROR: ${operatorProblem}`);
    process.exit(1);
  }

  const tableName = `${args.environment}-env-passes`;
  const maxUses = args.maxUses ?? passType.defaultMaxUses ?? 1;
  const validityPeriod = args.validityPeriod ?? passType.defaultValidityPeriod ?? undefined;
  const host = args.host ?? (args.environment === "prod" ? "submit.diyaccounting.co.uk" : `${args.environment}-submit.diyaccounting.co.uk`);

  console.log(`=== Generating ${args.quantity} ${args.passType} pass(es) for ${args.environment} ===`);
  if (!toBucket) {
    console.log(`  Bundle: ${passType.bundleId}`);
    console.log(`  Max uses: ${maxUses}`);
    console.log(`  Validity: ${validityPeriod || "unlimited"}`);
    console.log(`  Table: ${tableName}`);
    if (args.email) console.log(`  Email: ${shown(args.email)}`);
    console.log("");
  }

  // Set environment variables for passService
  process.env.PASSES_DYNAMODB_TABLE_NAME = tableName;

  // Fetch email hash secret if needed
  if (args.email) {
    try {
      const { SecretsManagerClient, GetSecretValueCommand } = await import("@aws-sdk/client-secrets-manager");
      const client = new SecretsManagerClient({ region: process.env.AWS_REGION || "eu-west-2" });
      const response = await client.send(new GetSecretValueCommand({ SecretId: `${args.environment}/submit/email-hash-secret` }));
      process.env.EMAIL_HASH_SECRET = response.SecretString;
      const { initializeEmailHashSecret } = await import("../app/lib/emailHash.js");
      await initializeEmailHashSecret();
    } catch (err) {
      console.error(`ERROR: Could not fetch email hash secret, and the pass must be restricted to the email: ${err.message}`);
      process.exit(1);
    }
  }

  // Generate passes
  const { createPass } = await import("../app/services/passService.js");
  const results = [];
  const outputs = [];
  const emailInFiles = isPublicLog() ? undefined : args.email || undefined;
  const files = args.qr || toBucket ? passFileWriter(args.to) : null;

  try {
    // A bucket that refuses the write stops the run before it makes a pass.
    if (toBucket) await files.writeDetails(outputs);

    for (let i = 0; i < args.quantity; i++) {
      const pass = await createPass({
        passTypeId: args.passType,
        bundleId: passType.bundleId,
        validityPeriod: validityPeriod || undefined,
        maxUses,
        restrictedToEmail: args.email || undefined,
        createdBy: args.createdBy ?? `local-script#${process.env.USER || "unknown"}`,
        notes: args.notes || undefined,
        actor: passType.test ? "test-user" : "operator",
        ...(passType.test ? { testPass: true } : {}),
      });
      results.push(pass);

      if (files) {
        const passUrl = `https://${host}/pass.html?pass=${pass.code}`;
        const qrBuffer = await generatePassQrCodeBuffer({ code: pass.code, url: passUrl });
        const annotatedSvg = await generateAnnotatedPassQrCodeSvg({
          code: pass.code,
          url: passUrl,
          bundleName: passType.bundleId,
          maxUses,
          email: emailInFiles,
          validUntil: pass.validUntil || undefined,
        });
        // An S3 error and an access log name the object's key, so the key holds no code.
        const qrName = toBucket ? `pass-${i + 1}` : `qr-${pass.code}`;
        const qrFileName = `${qrName}.png`;
        const svgFileName = `${qrName}-annotated.svg`;
        outputs.push({
          ...buildPassDetails(pass, passUrl, emailInFiles),
          qrCodeFile: qrFileName,
          qrCodeSvgFile: svgFileName,
          qrCodeBase64: `data:image/png;base64,${qrBuffer.toString("base64")}`,
        });
        await files.writeDetails(outputs);
        await files.writeQrCode(qrFileName, qrBuffer, "image/png");
        await files.writeQrCode(svgFileName, annotatedSvg, "image/svg+xml");
      }
    }
  } catch (err) {
    if (!toBucket) throw err;
    // The message of an AWS error can repeat the request, which holds the code.
    const status = err.$metadata?.httpStatusCode;
    console.error(`ERROR: ${err.name}${status ? ` (HTTP ${status})` : ""} after ${results.length} of ${args.quantity} pass(es)`);
    process.exit(1);
  }

  if (toBucket) {
    console.log(`Generated ${results.length} ${args.passType} pass(es) for ${args.environment}`);
    return;
  }
  if (args.qr) console.log(`QR codes saved to ${QR_CODES_DIR}/ and pass details to passes-output.json`);

  // Display results
  console.log("=== Generated Passes ===");
  console.log("");
  for (const pass of results) {
    const url = `https://${host}/pass.html?pass=${pass.code}`;
    console.log(`  Code:        ${pass.code}`);
    console.log(`  URL:         ${url}`);
    console.log(`  Bundle:      ${pass.bundleId}`);
    console.log(`  Valid from:  ${pass.validFrom}`);
    console.log(`  Valid until: ${pass.validUntil || "unlimited"}`);
    console.log(`  Max uses:    ${pass.maxUses}`);
    if (args.email) console.log(`  Email:       ${shown(args.email)}`);
    console.log("");
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  });
}
