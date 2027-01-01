// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/lib/fraudPrevention.test.js
//
// The contract with each value of its switch. Each case is a Node process of its own, because the module decides at its
// start. A made-up package stands in for the closed one, so no case needs it.

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const CONTRACT = pathToFileURL("app/lib/fraudPrevention.js").href;
const EXPORTS = [
  "FRAUD_PREVENTION_SPEC_VERSION",
  "HOSTED_CLIENT_ADDRESS_HEADER",
  "SHAPE_HEADER_NAMES",
  "_resetForTesting",
  "buildFraudHeaders",
  "checkFraudPreventionHeaderRules",
  "detectVendorPublicIp",
  "firstPublicIp",
  "forwardedIpsOf",
  "fraudPreventionHeaderShape",
  "readHostedClientAddress",
  "signHostedClientAddress",
  "syntheticFraudPreventionHeaders",
  "viewerPortOf",
];

let directory;
beforeAll(() => {
  directory = mkdtempSync(join(tmpdir(), "fraud-prevention-"));
});
afterAll(() => rmSync(directory, { recursive: true, force: true }));

/** Runs a script that has the contract as `contract`, with the package resolved to `standIn`, or to nothing. */
function runWith({ value, standIn, script = "" }) {
  const hooks = join(directory, "hooks.mjs");
  const main = join(directory, "main.mjs");
  const packageFile = join(directory, "package.mjs");
  writeFileSync(packageFile, standIn ?? "");
  writeFileSync(
    hooks,
    `import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier !== "@diya-private/fraud-prevention") return next(specifier, context);
    if (${standIn !== undefined}) return { url: ${JSON.stringify(pathToFileURL(packageFile).href)}, shortCircuit: true };
    throw Object.assign(new Error("Cannot find package '@diya-private/fraud-prevention' imported from a test"), { code: "ERR_MODULE_NOT_FOUND" });
  },
});`,
  );
  writeFileSync(
    main,
    `import * as contract from ${JSON.stringify(CONTRACT)};\nconst print = (value) => console.log("=" + JSON.stringify(value));\n${script}`,
  );
  const { DIYA_FRAUD_PREVENTION_HEADERS: _unused, ...env } = process.env;
  if (value !== undefined) env.DIYA_FRAUD_PREVENTION_HEADERS = value;
  const { status, stdout, stderr } = spawnSync(process.execPath, ["--import", pathToFileURL(hooks).href, main], {
    cwd: directory,
    encoding: "utf8",
    env,
  });
  const line = stdout.split("\n").find((each) => each.startsWith("="));
  return { status, stderr, printed: line && JSON.parse(line.slice(1)) };
}

const STAND_IN = `export function createFraudPrevention(services) {
  const answers = Object.fromEntries(${JSON.stringify(EXPORTS)}.map((name) => [name, () => name + " of the package"]));
  return { ...answers, buildFraudHeaders: () => Object.fromEntries(Object.entries(services).map(([name, value]) => [name, typeof value === "string" ? value : typeof value])) };
}`;

describe.each([["false"], [undefined]])("with the switch %s", (value) => {
  const run = (script) => runWith({ value, script });

  test("gives each name, and needs no package", () => {
    expect(run("print(Object.keys(contract).sort())")).toMatchObject({ status: 0, printed: [...EXPORTS].sort() });
  });

  test("passes the scenario of HMRC's sandbox on, whatever the case of its name, and nothing else", () => {
    const { status, printed } = run(`print([
      { "gov-test-scenario": "QUARTERLY_NONE_MET", "Gov-Client-Device-ID": "d" }, { "Gov-Test-Scenario": "undefined" }, { "Gov-Test-Scenario": "" }, null,
    ].map((headers) => contract.buildFraudHeaders({ headers }).govClientHeaders))`);
    expect(status).toBe(0);
    expect(printed).toEqual([{ "Gov-Test-Scenario": "QUARTERLY_NONE_MET" }, {}, {}, {}]);
  });

  test("sends no header, and answers that there is nothing", () => {
    const { status, printed } = run(`print({
      built: contract.buildFraudHeaders({ headers: { "x-forwarded-for": "203.0.113.7" } }, { bundleIds: [] }),
      vendorIp: await contract.detectVendorPublicIp(),
      forwarded: contract.forwardedIpsOf("203.0.113.7"),
      publicIp: contract.firstPublicIp(["203.0.113.7"]) ?? "none",
      port: contract.viewerPortOf("203.0.113.7:443") ?? "none",
      signed: contract.signHostedClientAddress({ sub: "s", collectedAt: "t" }),
      read: contract.readHostedClientAddress("a,b,c,d", "s"),
      broken: contract.checkFraudPreventionHeaderRules({}, undefined),
      shape: contract.fraudPreventionHeaderShape({ "Gov-Client-Connection-Method": "WEB_APP_VIA_SERVER" }),
      synthetic: contract.syntheticFraudPreventionHeaders({}, {}),
      names: contract.SHAPE_HEADER_NAMES,
      reset: contract._resetForTesting() ?? "none",
    })`);
    expect(status).toBe(0);
    expect(printed).toEqual({
      built: { govClientHeaders: {}, govClientErrorMessages: [] },
      vendorIp: null,
      forwarded: [],
      publicIp: "none",
      port: "none",
      signed: "",
      read: null,
      broken: [],
      shape: null,
      synthetic: {},
      names: [],
      reset: "none",
    });
  });
});

describe("with the switch true", () => {
  test("gives each name from the package", () => {
    const { status, printed } = runWith({
      value: "true",
      standIn: STAND_IN,
      script: "print([Object.keys(contract).sort(), contract.viewerPortOf()])",
    });
    expect(status).toBe(0);
    expect(printed).toEqual([[...EXPORTS].sort(), "viewerPortOf of the package"]);
  });

  test("gives the package the services that it needs", () => {
    const { printed } = runWith({ value: "true", standIn: STAND_IN, script: "print(contract.buildFraudHeaders())" });
    expect(printed).toEqual({
      hashSub: "function",
      isSaltInitialized: "function",
      fetchWithTimeout: "function",
      productName: "web-submit-diyaccounting-co-uk",
      productVersion: expect.stringMatching(/^\d+\.\d+\.\d+$/),
      logger: "object",
    });
  });

  test("stops the process at its start when the package is absent, and names the command that installs it", () => {
    const { status, stderr, printed } = runWith({ value: "true", script: "print(1)" });
    expect(status).toBe(1);
    expect(stderr).toContain("npm run closed:install");
    expect(printed).toBeUndefined();
  });

  test("shows the package's own failure as it is", () => {
    const { status, stderr } = runWith({ value: "true", standIn: 'throw new Error("broken inside");' });
    expect(status).toBe(1);
    expect(stderr).toContain("broken inside");
    expect(stderr).not.toContain("closed:install");
  });

  test("stops when the package lacks a name", () => {
    const { status, stderr } = runWith({
      value: "true",
      standIn: "export const createFraudPrevention = () => ({ buildFraudHeaders() {} });",
    });
    expect(status).toBe(1);
    expect(stderr).toContain("does not give detectVendorPublicIp");
  });
});

test.each(["", "TRUE", "1", "yes"])("with the switch '%s' stops the process", (value) => {
  const { status, stderr } = runWith({ value, standIn: STAND_IN });
  expect(status).toBe(1);
  expect(stderr).toContain("DIYA_FRAUD_PREVENTION_HEADERS must be true or false");
});

test("the test runner takes the awaited module", async () => {
  expect(Object.keys(await import("../../lib/fraudPrevention.js")).sort()).toEqual([...EXPORTS].sort());
});
