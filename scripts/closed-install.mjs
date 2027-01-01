#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability OPS-233 Install the closed npm package
// - **Use when:** a laptop, a workflow job or the Lambda image needs the closed package that closed-package.json pins, or its version changes.
// - **Does:** closed-install.mjs does nothing unless DIYA_FRAUD_PREVENTION_HEADERS is true. Then it takes a CodeArtifact token with the caller's AWS credentials, installs the pinned version from the store of the environment's account with no change of package.json or package-lock.json, and removes the token. With --npmrc it writes the token's npmrc for a build secret and installs nothing. npm runs it after each npm install. .github/actions/closed-install runs it in a job and turns the headers on for the job's next steps, and scripts/docker-build.sh gives it to the image build.
// - **Run:** `DIYA_FRAUD_PREVENTION_HEADERS=true AWS_PROFILE=<profile> npm run closed:install`; `node scripts/closed-install.mjs --npmrc <file>`
// - **Entry:** `scripts/closed-install.mjs:closedInstall`; `.github/actions/closed-install/action.yml`; `scripts/docker-build.sh`
// - **Files:** scripts/closed-install.mjs, closed-package.json, scripts/docker-build.sh, .github/actions/closed-install/action.yml, .github/actions/setup-toolchain/action.yml, Dockerfile, app/unit-tests/scripts/closedInstall.test.js, app/unit-tests/closedPackageWiring.test.js
// - **Keywords:** closed package, private npm package, codeartifact, npm token, fraud prevention headers, closed:install, build secret
// - **Related:** OPS-229, HMRC-47, OPS-144
// @end-capability

// scripts/closed-install.mjs
//
// usage: node scripts/closed-install.mjs [--npmrc <file>]
//   DIYA_FRAUD_PREVENTION_HEADERS  true installs, false (the default) does nothing; .env can hold it
//   ENVIRONMENT_NAME               prod reads the prod account's store, any other value ci's
//   AWS credentials                from the SDK's own chain: the environment, AWS_PROFILE or a single sign-on session
//
// The npm cache of a workflow is open to every pull request, so the install has a cache of its own, which goes with the token.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { dotenvConfigIfNotBlank } from "../app/lib/env.js";

const SWITCH = "DIYA_FRAUD_PREVENTION_HEADERS";
const PIN_FILE = "closed-package.json";
const STORE = { region: "eu-west-2", domain: "submit", repository: "closed-packages" };
const ACCOUNTS = { ci: "367191799875", prod: "972912397388" };
const TOKEN_SECONDS = 900;
const NO_CREDENTIALS = [
  "CredentialsProviderError",
  "ExpiredTokenException",
  "ExpiredToken",
  "UnrecognizedClientException",
  "TokenProviderError",
];

export function isOn(env) {
  const value = env[SWITCH] ?? "false";
  if (value !== "true" && value !== "false") throw new Error(`${SWITCH} must be true or false`);
  return value === "true";
}

export const storeOf = (env) => (env.ENVIRONMENT_NAME === "prod" ? "prod" : "ci");

export function npmrcOf({ name, endpoint, token }) {
  const registry = endpoint.endsWith("/") ? endpoint : `${endpoint}/`;
  return `${name.split("/")[0]}:registry=${registry}\n${registry.replace(/^https?:/, "")}:_authToken=${token}\n`;
}

/** What the caller must do, for an answer of AWS that refuses the token. */
export function explain(error, environment) {
  const account = `the ${environment} account (${ACCOUNTS[environment]})`;
  if (NO_CREDENTIALS.includes(error.name)) {
    return `No AWS credentials for ${account}: ${error.name}. Sign in (aws sso login --sso-session diyaccounting), name a profile of that account in AWS_PROFILE, and run npm run closed:install again. Without access to the store, set ${SWITCH}=false.`;
  }
  if (error.name === "AccessDeniedException") {
    return `These AWS credentials may not read the package store of ${account}. They need codeartifact:GetAuthorizationToken, codeartifact:GetRepositoryEndpoint, codeartifact:ReadFromRepository and sts:GetServiceBearerToken. Use a profile of that account, or set ENVIRONMENT_NAME to the account that you are signed in to (ci or prod).`;
  }
  if (error.name === "ResourceNotFoundException") {
    return `${account} has no package store ${STORE.domain}/${STORE.repository}. Deploy ${environment}-env-ClosedPackageStack first.`;
  }
  return `The package store of ${account} gave no token: ${[error.name, error.message].filter(Boolean).join(": ")}`;
}

async function readStore(environment) {
  // Read only when it is needed, because an install without the development packages has no SDK client.
  const { CodeartifactClient, GetAuthorizationTokenCommand, GetRepositoryEndpointCommand } = await import("@aws-sdk/client-codeartifact");
  const client = new CodeartifactClient({ region: STORE.region });
  const owner = { domain: STORE.domain, domainOwner: ACCOUNTS[environment] };
  const { authorizationToken } = await client.send(new GetAuthorizationTokenCommand({ ...owner, durationSeconds: TOKEN_SECONDS }));
  const { repositoryEndpoint } = await client.send(
    new GetRepositoryEndpointCommand({ ...owner, repository: STORE.repository, format: "npm" }),
  );
  return { token: authorizationToken, endpoint: repositoryEndpoint };
}

function installedVersion(name) {
  const manifest = join("node_modules", name, "package.json");
  return existsSync(manifest) ? JSON.parse(readFileSync(manifest, "utf8")).version : null;
}

/**
 * Installs the pinned package into node_modules of the working directory, or writes its npmrc to a file.
 * @param {{env?: object, npmrc?: string, read?: function, log?: function}} options
 */
export async function closedInstall({ env = process.env, npmrc, read = readStore, log = console.log } = {}) {
  if (!isOn(env)) {
    log(`closed:install: ${SWITCH} is not true, so the closed package is not installed`);
    return;
  }
  const { name, version } = JSON.parse(readFileSync(PIN_FILE, "utf8"));
  if (!npmrc && installedVersion(name) === version) {
    log(`closed:install: ${name} ${version} is installed already`);
    return;
  }
  const environment = storeOf(env);
  let store;
  try {
    store = await read(environment);
  } catch (error) {
    throw new Error(explain(error, environment), { cause: error });
  }
  if (env.GITHUB_ACTIONS === "true") log(`::add-mask::${store.token}`);
  const text = npmrcOf({ name, ...store });
  if (npmrc) {
    writeFileSync(npmrc, text, { mode: 0o600 });
    return;
  }
  const directory = mkdtempSync(join(tmpdir(), "closed-install-"));
  try {
    const userconfig = join(directory, "npmrc");
    writeFileSync(userconfig, text, { mode: 0o600 });
    execFileSync(
      "npm",
      [
        "install",
        "--no-save",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--no-update-notifier",
        `--userconfig=${userconfig}`,
        `--cache=${join(directory, "cache")}`,
        `${name}@${version}`,
      ],
      { env, stdio: ["ignore", "ignore", "inherit"] },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  if (installedVersion(name) !== version) throw new Error(`npm did not install ${name} ${version}`);
  log(`closed:install: installed ${name} ${version} from the ${environment} store`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [option, npmrc, ...rest] = process.argv.slice(2);
    if (option !== undefined && (option !== "--npmrc" || !npmrc || rest.length > 0)) {
      throw new Error("usage: node scripts/closed-install.mjs [--npmrc <file>]");
    }
    dotenvConfigIfNotBlank({ path: ".env" });
    await closedInstall({ npmrc });
  } catch (error) {
    console.error(`closed:install: ${error.message}`);
    process.exitCode = 1;
  }
}
