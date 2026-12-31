// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/videoCompaniesHouseSignIn.browser.test.js
// The Companies House sign-in through GOV.UK One Login, on stand-in pages with the ids of the real ones: what a recording
// is told, and on which page.

import { test, expect } from "@playwright/test";
import { authoriseWithCompaniesHouse } from "../../behaviour-tests/steps/behaviour-companies-house-filing-steps.js";

const COMPANIES_HOUSE = "https://identity.companies-house.example";
const ONE_LOGIN = "https://signin.account.gov.uk";
const APP = "https://app.example";
const CODE_ANSWER_MS = 1500;

const PAGES = {
  [`${COMPANIES_HOUSE}/oauth2/authorise`]: `<a href="${ONE_LOGIN}/start">Go to GOV.UK One Login</a>`,
  [`${ONE_LOGIN}/start`]: `<a id="sign-in-button" href="${ONE_LOGIN}/enter-email">Sign in</a>`,
  [`${ONE_LOGIN}/enter-email`]: `<form action="${ONE_LOGIN}/enter-password"><input id="email" /><button>Continue</button></form>`,
  [`${ONE_LOGIN}/enter-password`]: `<form action="${ONE_LOGIN}/enter-authenticator-app-code"><input id="password" /><button>Continue</button></form>`,
  [`${ONE_LOGIN}/enter-authenticator-app-code`]: `<form action="${COMPANIES_HOUSE}/oauth2/company"><input id="code" /><button>Continue</button></form>`,
  [`${COMPANIES_HOUSE}/oauth2/company`]: `<form action="${COMPANIES_HOUSE}/oauth2/permission"><input id="auth_code" /><button id="submit">Continue</button></form>`,
  [`${COMPANIES_HOUSE}/oauth2/permission`]: `<a id="is_auth_confirmed" href="${APP}/companies-house/filingCallback.html">Allow</a>`,
  [`${APP}/companies-house/filingCallback.html`]: "<h1>Back</h1>",
};

test("times the wait for the answer to the security code, and speaks on the page that asks for the company's code", async ({
  page,
}, testInfo) => {
  await page.route("**/*", async (route) => {
    const { origin, pathname } = new URL(route.request().url());
    const body = PAGES[`${origin}${pathname}`];
    if (!body) return route.fulfill({ status: 404, body: "" });
    if (pathname === "/oauth2/company") await new Promise((resolve) => setTimeout(resolve, CODE_ANSWER_MS));
    return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Sign in</title>${body}` });
  });
  await page.goto(`${COMPANIES_HOUSE}/oauth2/authorise`);

  const waits = [];
  const spokenOn = [];
  await authoriseWithCompaniesHouse(
    page,
    { userId: "person@example.com", password: "a-password", companyAuthCode: "ABC123", totpSecret: "JBSWY3DPEHPK3PXP" },
    testInfo.outputDir,
    {
      waiting: async (wait) => {
        const from = new URL(page.url()).pathname;
        const start = Date.now();
        const answer = await wait();
        waits.push({ from, ms: Date.now() - start });
        return answer;
      },
      onCompanyAuthCodePage: async () => {
        spokenOn.push({ path: new URL(page.url()).pathname, typed: await page.locator("#auth_code").inputValue() });
      },
    },
  );

  expect(spokenOn).toEqual([{ path: "/oauth2/company", typed: "" }]);
  const codeWait = waits.filter(({ from }) => from === "/enter-authenticator-app-code");
  expect(codeWait).toHaveLength(1);
  expect(codeWait[0].ms).toBeGreaterThanOrEqual(CODE_ANSWER_MS);
  expect(page.url()).toBe(`${APP}/companies-house/filingCallback.html`);
});
