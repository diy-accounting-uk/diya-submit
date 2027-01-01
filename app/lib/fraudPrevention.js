// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability HMRC-47 Take HMRC's fraud prevention headers from the closed package
// - **Use when:** code needs a fraud prevention function, or a process must run with or without the closed package.
// - **Does:** fraudPrevention.js reads DIYA_FRAUD_PREVENTION_HEADERS. With true it imports @diya-private/fraud-prevention, gives the package Submit's salt, fetch, product name and logger, and exports its functions; a process without the package stops at its start. With false, the default, it exports the same names, sends no Gov-Client or Gov-Vendor header, passes HMRC's sandbox header Gov-Test-Scenario on, and needs no package.
// - **Run:** `import { buildFraudHeaders } from "app/lib/fraudPrevention.js"`
// - **Entry:** `app/lib/fraudPrevention.js:buildFraudHeaders`
// - **Files:** app/lib/fraudPrevention.js, app/unit-tests/lib/fraudPrevention.test.js
// - **Keywords:** fraud prevention headers, closed package, diya-private, DIYA_FRAUD_PREVENTION_HEADERS, optional package, gov-client, gov-vendor, device id, vendor ip, header shape, synthetic request
// - **Related:** HMRC-26, HMRC-29, HMRC-42
// @end-capability

// app/lib/fraudPrevention.js
//
// HMRC's fraud prevention headers, from the closed package @diya-private/fraud-prevention.
//
// DIYA_FRAUD_PREVENTION_HEADERS says whether this process sends them:
//   true   the package is imported, and a process without it stops at its start
//   false  (and when the variable is not set) no Gov-Client or Gov-Vendor header is sent, and each export answers that
//          there is nothing
//
// The module awaits the package before it gives its exports, so an importer takes them as it takes any other.

import { createLogger } from "./logger.js";
import { hashSub, isSaltInitialized } from "../services/subHasher.js";
import { fetchWithTimeout } from "./httpFetch.js";
import { PACKAGE_NAME, PRODUCT_VERSION } from "./productVersion.js";

const SWITCH = "DIYA_FRAUD_PREVENTION_HEADERS";
const CLOSED_PACKAGE = "@diya-private/fraud-prevention";

// HMRC's sandbox takes the scenario of a test from this header. It is no fraud prevention header, so it goes on either way.
const TEST_SCENARIO_HEADER = "Gov-Test-Scenario";

function testScenarioOf(event) {
  const sent = Object.entries(event?.headers ?? {}).find(([name]) => name.toLowerCase() === TEST_SCENARIO_HEADER.toLowerCase())?.[1];
  return sent && sent !== "undefined" && sent !== "null" ? { [TEST_SCENARIO_HEADER]: sent } : {};
}

const WITHOUT_HEADERS = {
  buildFraudHeaders: (event) => ({ govClientHeaders: testScenarioOf(event), govClientErrorMessages: [] }),
  detectVendorPublicIp: async () => null,
  HOSTED_CLIENT_ADDRESS_HEADER: "x-mcp-hosted-client",
  forwardedIpsOf: () => [],
  firstPublicIp: () => undefined,
  viewerPortOf: () => undefined,
  signHostedClientAddress: () => "",
  readHostedClientAddress: () => null,
  checkFraudPreventionHeaderRules: () => [],
  FRAUD_PREVENTION_SPEC_VERSION: "none",
  fraudPreventionHeaderShape: () => null,
  syntheticFraudPreventionHeaders: () => ({}),
  SHAPE_HEADER_NAMES: [],
  _resetForTesting: () => {},
};

function sendsHeaders() {
  const value = process.env[SWITCH] ?? "false";
  if (value !== "true" && value !== "false") throw new Error(`${SWITCH} must be true or false`);
  return value === "true";
}

async function importClosedPackage() {
  try {
    // The name is a variable because Vite resolves a literal one before the code runs, and a public clone has no package.
    return await import(/* @vite-ignore */ CLOSED_PACKAGE);
  } catch (error) {
    if (error.code !== "ERR_MODULE_NOT_FOUND" || !error.message.includes(`'${CLOSED_PACKAGE}'`)) throw error;
    throw new Error(`${SWITCH} is true and ${CLOSED_PACKAGE} is not installed. Run: npm run closed:install`, { cause: error });
  }
}

async function withHeaders() {
  const { createFraudPrevention } = await importClosedPackage();
  const fraudPrevention = createFraudPrevention({
    hashSub,
    isSaltInitialized,
    fetchWithTimeout,
    productName: PACKAGE_NAME,
    productVersion: PRODUCT_VERSION,
    logger: createLogger({ source: "app/lib/fraudPrevention.js" }),
  });
  const missing = Object.keys(WITHOUT_HEADERS).filter((name) => fraudPrevention[name] === undefined);
  if (missing.length > 0) throw new Error(`${CLOSED_PACKAGE} does not give ${missing.join(", ")}`);
  return fraudPrevention;
}

export const {
  buildFraudHeaders,
  detectVendorPublicIp,
  HOSTED_CLIENT_ADDRESS_HEADER,
  forwardedIpsOf,
  firstPublicIp,
  viewerPortOf,
  signHostedClientAddress,
  readHostedClientAddress,
  checkFraudPreventionHeaderRules,
  FRAUD_PREVENTION_SPEC_VERSION,
  fraudPreventionHeaderShape,
  syntheticFraudPreventionHeaders,
  SHAPE_HEADER_NAMES,
  _resetForTesting,
} = sendsHeaders() ? await withHeaders() : WITHOUT_HEADERS;
