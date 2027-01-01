// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/closedInstall.test.js
//
// The installer against a registry of its own, which holds a made-up package and asks for the token.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { closedInstall, explain, isOn, npmrcOf, storeOf } from "../../../scripts/closed-install.mjs";

const SCRIPT = resolve("scripts/closed-install.mjs");
const home = process.cwd();
const TOKEN = "made-up-token";
const PIN = { name: "@diya-private/fraud-prevention", version: "9.9.9" };

const REGISTRY = `
import http from "node:http"; import fs from "node:fs"; import { createHash } from "node:crypto";
const tarball = fs.readFileSync(process.argv[2]);
const server = http.createServer((request, response) => {
  fs.appendFileSync(process.argv[3], request.url + " " + (request.headers.authorization ?? "none") + "\\n");
  if (request.headers.authorization !== "Bearer ${TOKEN}") return response.writeHead(401).end("{}");
  if (request.url.endsWith(".tgz")) return response.end(tarball);
  const base = "http://localhost:" + server.address().port + "/npm/closed-packages/";
  const dist = { tarball: base + "package.tgz", integrity: "sha512-" + createHash("sha512").update(tarball).digest("base64") };
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ name: "${PIN.name}", "dist-tags": { latest: "${PIN.version}" }, versions: { "${PIN.version}": { name: "${PIN.name}", version: "${PIN.version}", dist } } }));
});
server.listen(0, () => console.log(server.address().port));
`;

let directory;
let registry;
let endpoint;
let project;
const lines = [];
const on = (more = {}) => ({
  ...process.env,
  DIYA_FRAUD_PREVENTION_HEADERS: "true",
  TMPDIR: join(directory, "tmp"),
  GITHUB_ACTIONS: "",
  ...more,
});
const read = async () => ({ token: TOKEN, endpoint });
const log = (line) => lines.push(line);

beforeAll(async () => {
  directory = mkdtempSync(join(tmpdir(), "closed-install-test-"));
  mkdirSync(join(directory, "package"));
  writeFileSync(join(directory, "package/package.json"), JSON.stringify({ ...PIN, type: "module", main: "index.js" }));
  writeFileSync(join(directory, "package/index.js"), "export const madeUp = true;\n");
  execFileSync("tar", ["-czf", "package.tgz", "package"], { cwd: directory });
  writeFileSync(join(directory, "registry.mjs"), REGISTRY);
  registry = spawn(process.execPath, [join(directory, "registry.mjs"), join(directory, "package.tgz"), join(directory, "requests.log")]);
  const port = await new Promise((done) => registry.stdout.once("data", (data) => done(String(data).trim())));
  endpoint = `http://localhost:${port}/npm/closed-packages/`;
});
afterAll(() => {
  registry.kill();
  process.chdir(home);
  rmSync(directory, { recursive: true, force: true });
});
beforeEach(() => {
  lines.length = 0;
  project = mkdtempSync(join(directory, "project-"));
  process.chdir(project);
  writeFileSync("package.json", '{ "name": "project", "version": "1.0.0" }\n');
  writeFileSync(
    "package-lock.json",
    '{ "name": "project", "version": "1.0.0", "lockfileVersion": 3, "packages": { "": { "name": "project", "version": "1.0.0" } } }\n',
  );
  writeFileSync("closed-package.json", JSON.stringify(PIN));
});

const installed = () => join(project, "node_modules", PIN.name, "index.js");

describe("the switch", () => {
  test("false or no value installs nothing, reads no store and says so", async () => {
    const neverRead = async () => {
      throw new Error("read");
    };
    for (const env of [{}, { DIYA_FRAUD_PREVENTION_HEADERS: "false" }]) await closedInstall({ env, read: neverRead, log });
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("is not installed");
    expect(existsSync(installed())).toBe(false);
  });

  test("another value is refused", () => {
    expect(() => isOn({ DIYA_FRAUD_PREVENTION_HEADERS: "yes" })).toThrow("must be true or false");
    expect(() => isOn({ DIYA_FRAUD_PREVENTION_HEADERS: "" })).toThrow("must be true or false");
  });
});

describe("the install", () => {
  test("puts the pinned version in node_modules, and changes neither package.json nor the lock", async () => {
    const before = [readFileSync("package.json", "utf8"), readFileSync("package-lock.json", "utf8")];
    mkdirSync(join(directory, "tmp"), { recursive: true });
    await closedInstall({ env: on(), read, log });
    expect(existsSync(installed())).toBe(true);
    expect([readFileSync("package.json", "utf8"), readFileSync("package-lock.json", "utf8")]).toEqual(before);
    expect(readFileSync(join(directory, "requests.log"), "utf8")).toContain(`Bearer ${TOKEN}`);
    await closedInstall({ env: on(), read: () => Promise.reject(new Error("read again")), log });
    expect(lines.at(-1)).toContain("installed already");
  });

  test("leaves no token behind, and no copy of the package in npm's shared cache", async () => {
    const cache = join(project, "shared-cache");
    const own = mkdtempSync(join(directory, "own-"));
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = own;
    try {
      await closedInstall({ env: on({ npm_config_cache: cache }), read, log });
    } finally {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
    }
    expect(readdirSync(own)).toEqual([]);
    expect(existsSync(join(cache, "_cacache"))).toBe(false);
    const { status } = spawnSync("grep", ["-rq", TOKEN, project]);
    expect(status).toBe(1);
  });

  test("masks the token in a workflow's log, and prints it nowhere else", async () => {
    await closedInstall({ env: on({ GITHUB_ACTIONS: "true" }), read, log });
    expect(lines.filter((line) => line.includes(TOKEN))).toEqual([`::add-mask::${TOKEN}`]);
    lines.length = 0;
    rmSync("node_modules", { recursive: true });
    await closedInstall({ env: on(), read, log });
    expect(lines.join("\n")).not.toContain(TOKEN);
  });

  test("with a file for the npmrc writes it for its owner alone and installs nothing", async () => {
    await closedInstall({ env: on(), npmrc: "secret", read, log });
    expect(readFileSync("secret", "utf8")).toBe(npmrcOf({ name: PIN.name, endpoint, token: TOKEN }));
    expect(statSync("secret").mode & 0o777).toBe(0o600);
    expect(existsSync(installed())).toBe(false);
  });
});

test("the npmrc names the store for the package's scope alone", () => {
  expect(
    npmrcOf({ name: PIN.name, endpoint: "https://submit-1.d.codeartifact.eu-west-2.amazonaws.com/npm/closed-packages", token: "t" }),
  ).toBe(
    "@diya-private:registry=https://submit-1.d.codeartifact.eu-west-2.amazonaws.com/npm/closed-packages/\n//submit-1.d.codeartifact.eu-west-2.amazonaws.com/npm/closed-packages/:_authToken=t\n",
  );
});

test("prod reads its own account's store, and every other environment ci's", () => {
  expect(["prod", "ci", "proxy", undefined].map((name) => storeOf({ ENVIRONMENT_NAME: name }))).toEqual(["prod", "ci", "ci", "ci"]);
});

describe("a store that gives no token", () => {
  const failing = (name) => async () => {
    throw Object.assign(new Error("an answer of AWS"), { name });
  };

  test.each([
    ["CredentialsProviderError", "ci", "aws sso login"],
    ["ExpiredTokenException", "ci", "AWS_PROFILE"],
    ["AccessDeniedException", "prod", "codeartifact:GetAuthorizationToken"],
    ["ResourceNotFoundException", "prod", "prod-env-ClosedPackageStack"],
    ["TimeoutError", "ci", "TimeoutError"],
  ])("for %s says what is missing", async (name, environment, words) => {
    const env = on({ ENVIRONMENT_NAME: environment });
    await expect(closedInstall({ env, read: failing(name), log })).rejects.toThrow(words);
    expect(explain({ name }, environment)).toContain(environment === "prod" ? "972912397388" : "367191799875");
    expect(existsSync(installed())).toBe(false);
  });
});

test("an answer that it does not know keeps its own words", () => {
  expect(explain(new Error("getaddrinfo ENOTFOUND codeartifact.eu-west-2.amazonaws.com"), "ci")).toContain("getaddrinfo ENOTFOUND");
});

test("the command ends with 1 and one line when it has no credentials", () => {
  const env = { PATH: process.env.PATH, HOME: project, DIYA_FRAUD_PREVENTION_HEADERS: "true", AWS_EC2_METADATA_DISABLED: "true" };
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT], { cwd: project, env, encoding: "utf8" });
  expect(status).toBe(1);
  expect(stderr).toContain("closed:install: No AWS credentials for the ci account");
});

test("the command refuses an option that it does not know", () => {
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT, "--token"], { cwd: project, encoding: "utf8" });
  expect(status).toBe(1);
  expect(stderr).toContain("usage:");
});
