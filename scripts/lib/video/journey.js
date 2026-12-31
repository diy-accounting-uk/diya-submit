// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/lib/video/journey.js
//
// What a logged-in scene script needs standing up before the first frame: the local services for
// the simulator and proxy variants, the HMRC sandbox test user whose VAT registration number (and,
// for a script that declares the mtd-income-tax service, National Insurance number) gets typed
// into the form on camera, and the on-screen mask over the one-time code and the sign-in address.
//
// The identity provider is never named by the scene script. It comes from TEST_AUTH_PROVIDER,
// exactly as it does for the behaviour tests, so the same script proves locally against the
// simulator and records against a deployment through the Cognito Hosted UI.

import {
  createHmrcTestUser,
  provisionCompaniesHouseTestCompany,
  releaseCompaniesHouseTestCompany,
  runLocalDynamoDb,
  runLocalHttpServer,
  runLocalOAuth2Server,
} from "./behaviourSteps.js";
import { runLocalDiyaGlBucket } from "../../../behaviour-tests/helpers/localDiyaGlBucket.js";
import { mockIdentityEmail } from "../../../behaviour-tests/helpers/mockIdentity.js";

// Cognito's one-time code field, by every name its Hosted UI gives it. Masked on camera so a
// recording never shows a code being typed, while the rest of the sign-in stays on screen.
export const ONE_TIME_CODE_FIELDS =
  'input[name="totpCode"], input[name="SOFTWARE_TOKEN_MFA_CODE"], input[name="code"], input[type="text"][inputmode="numeric"]';

// The field that takes the address of the account that signs in. GOV.UK One Login's has the id, name and type "email".
export const SIGN_IN_ADDRESS_FIELDS =
  'input[type="email"], input[name="email"], input[id="email"], input[name="username"], input[autocomplete~="username"], input[autocomplete~="email"]';

export const CREDENTIAL_FIELDS = `${ONE_TIME_CODE_FIELDS}, ${SIGN_IN_ADDRESS_FIELDS}`;

export function authProviderFrom(env) {
  const provider = env.TEST_AUTH_PROVIDER;
  if (!provider) {
    throw new Error('a scene script with auth "user" needs TEST_AUTH_PROVIDER (mock, simulator or cognito-native)');
  }
  return provider;
}

export function authUsernameFrom(env) {
  const username = env.TEST_AUTH_USERNAME;
  if (!username) {
    throw new Error('a scene script with auth "user" needs TEST_AUTH_USERNAME');
  }
  return username;
}

// The address the site shows for the signed-in test user: the mock and simulator providers sign the
// username in with a synthetic email claim, and Cognito signs in with the address itself.
export function signedInAddressFrom(provider, username) {
  return provider === "mock" || provider === "simulator" ? mockIdentityEmail(username) : username;
}

// The simulator and proxy variants run the site, its data store and its upstreams in this
// process, the same way the behaviour tests' beforeAll does. Deployed environments set
// TEST_SERVER_HTTP=off and get nothing.
export async function startLocalServices(env) {
  if (env.TEST_SERVER_HTTP !== "run") return { stop: async () => {} };

  console.log("Starting local services for this capture (dynamodb, upstreams, site)...");
  const dynamo = await runLocalDynamoDb(
    env.TEST_DYNAMODB,
    env.BUNDLE_DYNAMODB_TABLE_NAME,
    env.HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME,
    env.RECEIPTS_DYNAMODB_TABLE_NAME,
  );
  // Accounting reads the account's DIYA-GL books on every visit, as it does on a deployed site.
  const diyaGlBucket = await runLocalDiyaGlBucket(env.TEST_SERVER_HTTP);
  const auth = await runLocalOAuth2Server(env.TEST_MOCK_OAUTH2);
  const server = await runLocalHttpServer(env.TEST_SERVER_HTTP, env.TEST_SERVER_HTTP_PORT);

  return {
    stop: async () => {
      server?.kill?.();
      auth?.kill?.();
      await diyaGlBucket.stop();
      await dynamo?.stop?.();
    },
  };
}

// TEST_HMRC_USERNAME and friends win when they are set; otherwise a sandbox run mints a fresh
// test user enrolled in hmrcServices (default ["mtd-vat"], matching createHmrcTestUser's own
// default). The VAT registration number always comes back for the script to type; the National
// Insurance number comes back only when hmrcServices asked for "mtd-income-tax" — a script that
// never requested it gets no nino, so a stray {{hmrcNino}} placeholder fails the run rather than
// silently typing nothing.
export async function resolveHmrcTestUser(env, hmrcServices = ["mtd-vat"]) {
  const wantsIncomeTax = hmrcServices.includes("mtd-income-tax");

  if (env.TEST_HMRC_USERNAME) {
    if (wantsIncomeTax && !env.TEST_HMRC_NINO) {
      throw new Error("a scene script whose hmrcServices includes mtd-income-tax needs TEST_HMRC_NINO alongside TEST_HMRC_USERNAME");
    }
    return {
      username: env.TEST_HMRC_USERNAME,
      password: env.TEST_HMRC_PASSWORD,
      vatNumber: env.TEST_HMRC_VAT_NUMBER,
      nino: wantsIncomeTax ? env.TEST_HMRC_NINO : undefined,
    };
  }

  if (env.HMRC_ACCOUNT !== "synthetic") {
    throw new Error(
      "a scene script with an hmrcAuthorise step needs TEST_HMRC_USERNAME, TEST_HMRC_PASSWORD and TEST_HMRC_VAT_NUMBER, " +
        "or HMRC_ACCOUNT=synthetic so the run can mint a test user",
    );
  }

  const clientId = env.HMRC_SANDBOX_CLIENT_ID || env.HMRC_CLIENT_ID;
  const clientSecret = env.HMRC_SANDBOX_CLIENT_SECRET || env.HMRC_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("minting an HMRC sandbox test user needs HMRC_SANDBOX_CLIENT_ID and HMRC_SANDBOX_CLIENT_SECRET");
  }

  console.log(`Minting an HMRC sandbox test user with ${hmrcServices.join(", ")} enrolment...`);
  const testUser = await createHmrcTestUser(clientId, clientSecret, { serviceNames: hmrcServices });
  if (wantsIncomeTax && !testUser.nino) {
    throw new Error("HMRC test user creation did not return a nino for the mtd-income-tax service");
  }
  console.log(`HMRC sandbox test user ready, VAT registration number ${testUser.vrn}`);
  return {
    username: testUser.userId,
    password: testUser.password,
    vatNumber: testUser.vrn,
    nino: wantsIncomeTax ? testUser.nino : undefined,
  };
}

// The company number the simulator lane keeps typing: the simulator's confirmation statement test company.
const SIMULATOR_COMPANY_NUMBER = "00000004";

// A script with companiesHouseTestCompany set gets a Companies House sandbox test company for
// the run, the same one the behaviour tests create, so the company-scoped sign-in has a
// company number and authentication code that belong together. The values feed the
// {{companiesHouseNumber}} placeholder and the companiesHouseAuthorise action. The simulator
// lane provisions nothing and keeps the canned number. release deletes the company and is safe
// to call on every path.
export async function provisionSceneCompany(env) {
  const company = await provisionCompaniesHouseTestCompany(env.DIY_SUBMIT_ENV_FILEPATH);
  if (!company.companyNumber) {
    return { companyNumber: SIMULATOR_COMPANY_NUMBER, authCode: undefined, release: async () => {} };
  }
  console.log(`Companies House sandbox test company ready, company number ${company.companyNumber}`);
  return {
    companyNumber: company.companyNumber,
    authCode: company.authCode,
    release: () => releaseCompaniesHouseTestCompany(company),
  };
}

// The browser-side body of installCredentialFieldMask's addInitScript, exported on its own so
// it can run against a fake document in a unit test with no browser at all — the same reason
// headlinePlacement.js's pure math sits outside overlay-runtime.js.
export function credentialFieldMaskInitScript({ selectors, appOrigin }) {
  // The app's own pages hold numeric text inputs (the VAT form's whole-number boxes) that match
  // the code input's selector, and show the test account's own address, so the mask applies only on
  // another origin.
  if (location.origin === appOrigin) return;
  const address = /[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+/;
  const unseen = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
  const mask = (element) => {
    if (element.style.getPropertyValue("-webkit-text-security") === "disc") return;
    element.style.setProperty("-webkit-text-security", "disc", "important");
    element.style.setProperty("text-security", "disc", "important");
    element.style.setProperty("color", "transparent", "important");
    element.style.setProperty("text-shadow", "0 0 10px rgba(0,0,0,0.85)", "important");
  };
  // An address in the page's text is masked in the smallest element that holds all of it, so one that is split over
  // elements ("name" and "@example.com") is masked too.
  const maskAddressText = (element) => {
    if (unseen.has(element.tagName) || !address.test(element.textContent)) return;
    const holders = [...element.children].filter((child) => !unseen.has(child.tagName) && address.test(child.textContent));
    holders.forEach(maskAddressText);
    const rest = [...element.childNodes].filter((node) => !holders.includes(node) && !unseen.has(node.nodeName));
    if (address.test(rest.map((node) => node.textContent).join(""))) [element, ...element.querySelectorAll("*")].forEach(mask);
  };
  const apply = () => {
    document.querySelectorAll(selectors).forEach(mask);
    for (const field of document.querySelectorAll("input, textarea")) if (address.test(field.value)) mask(field);
    if (document.body) maskAddressText(document.body);
  };
  document.addEventListener("DOMContentLoaded", apply);
  // What a person types changes no node of the document, so the observer below does not see it.
  document.addEventListener("input", apply, true);
  // An init script runs at the very start of a new document, sometimes before the browser has
  // parsed <html> itself, so document.documentElement can still be null the instant this runs —
  // Playwright then throws "Failed to execute 'observe' on 'MutationObserver': parameter 1 is
  // not of type 'Node'" into the page's own console, repeatedly, on every navigation through an
  // identity provider's hosted UI and back. Retry on the next animation frame until the root
  // element exists, rather than letting the observer call fail.
  const observeRoot = () => {
    if (document.documentElement) {
      new MutationObserver(apply).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    } else {
      requestAnimationFrame(observeRoot);
    }
  };
  observeRoot();
}

export async function installCredentialFieldMask(page, baseUrl) {
  await page.addInitScript(credentialFieldMaskInitScript, { selectors: CREDENTIAL_FIELDS, appOrigin: new URL(baseUrl).origin });
}
