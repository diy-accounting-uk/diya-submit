// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/welshCallbacks.browser.test.js
//
// The callback pages keep their registered English addresses. A reader whose stored choice is Welsh
// reads each one in Welsh, the skip link included; a reader with no choice reads it in English.

import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";

const PUBLIC_ROOT = path.join(process.cwd(), "web/public");

const CONTENT_TYPES = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".toml": "text/x-toml",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const CALLBACKS = [
  // Each is opened with no authorisation code: the connection or the sign-in has failed, or there is none to finish.
  {
    page: "companies-house/filingCallback.html",
    welsh: "Dim mewngofnodi i’w gwblhau",
    english: "No sign-in to finish",
  },
  {
    page: "activities/submitVatCallback.html",
    welsh: "Nid oes gan y dudalen hon ddim ar ôl i’w wneud",
    english: "This page has nothing left to do",
  },
  { page: "auth/loginWithCognitoCallback.html", welsh: "Nid oedd modd i ni eich mewngofnodi", english: "We could not sign you in" },
  { page: "auth/loginWithMockCallback.html", welsh: "Nid oedd modd i ni eich mewngofnodi", english: "We could not sign you in" },
];

// answer.until holds every answer of the server back.
async function openCallback(page, callbackPath, language, answer = { status: 200, body: {} }) {
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "localhost") {
      await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      await answer.until;
      await route.fulfill({ status: answer.status, contentType: "application/json", body: JSON.stringify(answer.body) });
      return;
    }
    const filePath = path.join(PUBLIC_ROOT, decodeURIComponent(url.pathname));
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      await route.fulfill({
        status: 200,
        contentType: CONTENT_TYPES[path.extname(filePath)] || "application/octet-stream",
        body: fs.readFileSync(filePath),
      });
    } else {
      await route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
    }
  });
  if (language) await page.addInitScript((choice) => localStorage.setItem("siteLanguage", choice), language);
  await page.goto(`http://localhost:3000/${callbackPath}`, { waitUntil: "load" });
}

test.describe("Callback pages and the language choice", () => {
  for (const { page: callbackPath, welsh, english } of CALLBACKS) {
    test(`${callbackPath} reads in Welsh, skip link included, for a Welsh choice`, async ({ page }) => {
      await openCallback(page, callbackPath, "cy");
      expect(new URL(page.url()).pathname).toBe(`/${callbackPath}`);
      await expect(page.locator("html")).toHaveAttribute("lang", "cy");
      await expect(page.locator("body > .skip-link")).toHaveText("Neidio i’r prif gynnwys");
      await expect(page.locator("header h1")).toHaveText(welsh);
      await expect(page.locator("main")).not.toContainText("If nothing happens");
    });

    test(`${callbackPath} stays English with no choice`, async ({ page }) => {
      await openCallback(page, callbackPath, null);
      await expect(page.locator("body > .skip-link")).toHaveText("Skip to main content");
      await expect(page.locator("header h1")).toHaveText(english);
    });
  }
});

test.describe("The Companies House callback says what became of the sign-in", () => {
  const TOKEN = { companiesHouseGrantId: "3f2b8c1e-5d4a-4e7b-9c6d-1a2b3c4d5e6f", expiresIn: 3600 };
  const WORDS = {
    en: {
      notGiven: "You did not give access. Nothing was sent.",
      technical: "Companies House OAuth error: server_error",
      connectionFailed: "The connection failed. Nothing was sent. Technical detail: Failed to exchange Companies House token.",
      connecting: "Connecting to Companies House",
      connected: ["Connected to Companies House", "Your sign-in with Companies House is finished."],
      refused: ["Companies House did not give access", "Companies House sent you back with no authorisation. Nothing was filed."],
      nothing: [
        "No sign-in to finish",
        "This page has no Companies House sign-in to finish. The receipts of your filings are on the Receipts page.",
      ],
      receipts: ["Go to your receipts", "/hmrc/receipt/receipts.html"],
      failed: ["The connection to Companies House failed", "We could not finish your sign-in with Companies House. Nothing was filed."],
    },
    cy: {
      notGiven: "Ni wnaethoch roi mynediad. Nid oes dim wedi’i anfon.",
      technical: "Gwall OAuth Tŷ’r Cwmnïau: server_error",
      connectionFailed: "Methodd y cysylltiad. Nid oes dim wedi’i anfon. Manylion technegol: Failed to exchange Companies House token.",
      connecting: "Cysylltu â Thŷ’r Cwmnïau",
      connected: ["Wedi cysylltu â Thŷ’r Cwmnïau", "Mae eich mewngofnodi gyda Thŷ’r Cwmnïau wedi’i gwblhau."],
      refused: ["Ni wnaeth Tŷ’r Cwmnïau roi mynediad", "Anfonodd Tŷ’r Cwmnïau chi yn ôl heb awdurdodiad. Ni ffeiliwyd dim byd."],
      nothing: [
        "Dim mewngofnodi i’w gwblhau",
        "Nid oes gan y dudalen hon unrhyw fewngofnodi gyda Thŷ’r Cwmnïau i’w gwblhau. Mae derbynebau eich ffeiliau ar y dudalen Derbynebau.",
      ],
      receipts: ["Ewch i’ch derbynebau", "/hmrc/receipt/receipts.html"],
      failed: [
        "Methodd y cysylltiad â Thŷ’r Cwmnïau",
        "Nid oedd modd i ni gwblhau eich mewngofnodi gyda Thŷ’r Cwmnïau. Ni ffeiliwyd dim byd.",
      ],
    },
  };

  for (const language of ["en", "cy"]) {
    for (const [when, query, outcome, status] of [
      ["the code is exchanged", "?code=c&state=s1", "connected", 200],
      ["Companies House refuses", "?error=access_denied&state=s1", "refused", 200],
      ["the state is another's", "?code=c&state=s2", "failed", 200],
      ["the page is opened with no code", "", "nothing", 200],
      ["the exchange is refused", "?code=c&state=s1", "failed", 400],
    ]) {
      test(`when ${when}, in ${language}`, async ({ page }) => {
        let answer;
        const answered = new Promise((resolve) => (answer = resolve));
        await page.addInitScript(() => {
          sessionStorage.setItem("ch_oauth_state", "s1");
          sessionStorage.setItem("ch_oauth_scope", "scope");
        });
        await openCallback(page, `companies-house/filingCallback.html${query}`, language, { status, body: TOKEN, until: answered });
        const heading = page.locator("header h1");
        const words = WORDS[language];
        if (query === "?code=c&state=s1") await expect(heading).toHaveText(words.connecting);
        answer();
        await expect(heading).toHaveText(words[outcome][0]);
        await expect(page.locator("header .subtitle")).toHaveText(words[outcome][1]);
        await expect(page).toHaveTitle(`${words[outcome][0]} - DIY Accounting Submit`);
        if (outcome === "connected" || outcome === "nothing") await expect(page.locator(".status-message")).toHaveCount(0);
        else await expect(page.locator(".status-error")).toHaveCount(1);
        if (outcome === "nothing") {
          await expect(page.locator("main")).not.toContainText(language === "cy" ? "Ni ffeiliwyd" : "Nothing was filed");
          await page.route("**/hmrc/receipt/receipts.html", (route) => route.fulfill({ contentType: "text/html", body: "receipts" }));
          await page.locator("#navigationBtn", { hasText: words.receipts[0] }).click();
          await page.waitForURL(`**${words.receipts[1]}`);
        }
        if (status === 400) {
          await expect(page.locator(".status-message")).toHaveCount(1);
          await expect(page.locator(".status-error")).toContainText(words.connectionFailed);
          await expect(page.locator('.status-message-content span[lang="en"]')).toHaveCount(language === "cy" ? 1 : 0);
        }
        if (outcome === "refused") {
          await expect(page.locator(".status-error")).toContainText(words.notGiven);
          await expect(page.locator("main")).not.toContainText("access_denied");
        }
      });
    }

    test(`another code keeps its technical line, in ${language}`, async ({ page }) => {
      await openCallback(page, "companies-house/filingCallback.html?error=server_error&state=s1", language);
      await expect(page.locator(".status-error")).toContainText(WORDS[language].technical);
      await expect(page.locator('.status-message-content span[lang="en"]')).toHaveText(language === "cy" ? ["server_error"] : []);
    });
  }
});

test.describe("The messages after HMRC's answer, for a Welsh choice", () => {
  const GRANT_ID = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f";
  const SIGN_IN = "state=expected-state";
  const CHAT = `state=mcp.${GRANT_ID}.secret`;
  const ASK_AGAIN = "Gofynnwch i’r sgwrs am ddolen CThEF newydd.";

  async function openAnswer(page, { query, answer, stored = {} }) {
    await page.addInitScript(
      (items) => {
        localStorage.setItem("cognitoIdToken", "test-id-token");
        for (const [key, value] of Object.entries(items)) sessionStorage.setItem(key, value);
      },
      { oauth_state: "expected-state", ...stored },
    );
    await openCallback(page, `activities/submitVatCallback.html?${query}`, "cy", answer);
  }

  for (const { outcome, message, ...opened } of [
    {
      outcome: "HMRC's sign-in is complete",
      query: `code=c&${SIGN_IN}`,
      answer: { status: 200, body: { hmrcGrantId: GRANT_ID } },
      message: "Wedi mewngofnodi i CThEF...",
    },
    {
      outcome: "a chat's grant is given",
      query: `code=c&${CHAT}`,
      message: "Mae CThEF wedi rhoi mynediad. Ewch yn ôl i’ch sgwrs i barhau.",
    },
    {
      outcome: "a practice's grant is given",
      query: `code=c&${CHAT}`,
      stored: { practiceHmrcGrantId: GRANT_ID },
      message: "Wedi cysylltu â CThEF fel asiant.",
    },
    {
      outcome: "a person does not give a chat's grant",
      query: `error=access_denied&${CHAT}`,
      message: `Ni wnaethoch roi mynediad. Nid oes dim wedi’i anfon. ${ASK_AGAIN}`,
    },
    {
      outcome: "a person does not give access at HMRC's sign-in",
      query: `error=access_denied&${SIGN_IN}`,
      message: "Ni wnaethoch roi mynediad. Nid oes dim wedi’i anfon.",
    },
    {
      outcome: "HMRC refuses a chat's grant",
      query: `error=server_error&${CHAT}`,
      message: `Ni wnaeth CThEF roi mynediad (server_error). ${ASK_AGAIN}`,
    },
    {
      outcome: "a chat's grant comes back with no code",
      query: CHAT,
      message: `Ni wnaeth CThEF roi mynediad (dim cod awdurdodi). ${ASK_AGAIN}`,
    },
    {
      outcome: "a chat's grant cannot be saved",
      query: `code=c&${CHAT}`,
      answer: { status: 500, body: {} },
      message: `Nid oedd modd cadw mynediad CThEF (HTTP 500). ${ASK_AGAIN}`,
    },
  ]) {
    test(`are in Welsh when ${outcome}`, async ({ page }) => {
      await openAnswer(page, opened);
      await expect(page.locator(".status-message").last()).toContainText(message);
      await expect(page.locator("main")).not.toContainText("HMRC");
    });
  }

  test("name no activity in English when the sign-in fails, nor does the button back", async ({ page }) => {
    await openAnswer(page, {
      query: `code=c&${SIGN_IN}`,
      answer: { status: 500, body: {} },
      stored: { currentActivity: "/hmrc/vat/submitVat.html" },
    });
    await expect(page.locator(".status-message").last()).toContainText(
      "Methodd y cysylltiad. Nid oes dim wedi’i anfon. Manylion technegol: ",
    );
    await expect(page.locator("#navigationBtn")).toHaveText("Yn ôl i’ch gweithgaredd");
    await expect(page.locator("main")).not.toContainText("submit VAT");
  });

  for (const { outcome, reason, ...opened } of [
    { outcome: "a chat's grant is refused", query: `error=server_error&${CHAT}`, reason: "server_error" },
    { outcome: "a sign-in is refused", query: `error=server_error&${SIGN_IN}`, reason: "server_error" },
    {
      outcome: "the server says why a grant cannot be saved",
      query: `code=c&${CHAT}`,
      answer: { status: 409, body: { message: "This HMRC link has expired" } },
      reason: "This HMRC link has expired",
    },
    {
      outcome: "the code cannot be exchanged",
      query: `code=c&${SIGN_IN}`,
      answer: { status: 500, body: {} },
      reason: /^Failed to exchange token\./,
    },
  ]) {
    test(`mark the reason as English when ${outcome}`, async ({ page }) => {
      await openAnswer(page, opened);
      const marked = page.locator('.status-message-content span[lang="en"]');
      await expect(marked).toHaveCount(1);
      await expect(marked).toHaveText(reason);
    });
  }

  test("mark nothing as English when the page's own words give the reason", async ({ page }) => {
    await openAnswer(page, { query: `code=c&${CHAT}`, answer: { status: 500, body: {} } });
    await expect(page.locator(".status-message").last()).toContainText("(HTTP 500)");
    await expect(page.locator('.status-message [lang="en"]')).toHaveCount(0);
  });
});

test.describe("A sign-in callback says that the sign-in failed, why, and where to sign in again", () => {
  const WORDS = {
    en: {
      signingIn: ["Signing you in", "This takes a few seconds."],
      failed: ["We could not sign you in", "Your sign-in is not finished."],
      again: ["Sign in again", "/auth/login.html"],
      notGiven: "You did not give access. Nothing was sent.",
      refused: "Authentication error: server_error",
      noCode: "No valid authorisation code found. Please try again.",
      notVerified: "Security validation failed. Please try logging in again.",
      notExchanged: "Authentication failed: ",
    },
    cy: {
      signingIn: ["Yn eich mewngofnodi", "Mae hyn yn cymryd ychydig eiliadau."],
      failed: ["Nid oedd modd i ni eich mewngofnodi", "Nid yw eich mewngofnodi wedi’i gwblhau."],
      again: ["Mewngofnodi eto", "/cy/auth/login.html"],
      notGiven: "Ni wnaethoch roi mynediad. Nid oes dim wedi’i anfon.",
      refused: "Gwall dilysu: server_error",
      noCode: "Ni chafwyd cod awdurdodi dilys. Rhowch gynnig arall arni.",
      notVerified: "Methodd y gwiriad diogelwch. Rhowch gynnig arall ar fewngofnodi.",
      notExchanged: "Methodd y dilysu: ",
    },
  };

  for (const callback of ["loginWithCognitoCallback", "loginWithMockCallback"]) {
    for (const language of ["en", "cy"]) {
      for (const [when, query, verifier, reason] of [
        ["the person does not give access", "?error=access_denied&error_description=User+denied+access&state=s1", "v1", "notGiven"],
        ["the sign-in is refused", "?error=server_error&state=s1", "v1", "refused"],
        ["no code comes back", "", "v1", "noCode"],
        ["another tab started it", "?code=c&state=s1", null, "notVerified"],
        ["the code cannot be exchanged", "?code=c&state=s1", "v1", "notExchanged"],
      ]) {
        test(`${callback}, when ${when}, in ${language}`, async ({ page }) => {
          const words = WORDS[language];
          let answer;
          const answered = new Promise((resolve) => (answer = resolve));
          await page.addInitScript((codeVerifier) => {
            sessionStorage.setItem("cognito_oauth_state", "s1");
            sessionStorage.setItem("cognito_redirect_uri", "http://localhost:3000/auth/loginWithCognitoCallback.html");
            if (codeVerifier) sessionStorage.setItem("cognito_pkce_verifier", codeVerifier);
          }, verifier);
          await openCallback(page, `auth/${callback}.html${query}`, language, { status: 400, body: {}, until: answered });
          const heading = page.locator("header h1");
          const subtitle = page.locator("header .subtitle");
          if (reason === "notExchanged") {
            await expect(heading).toHaveText(words.signingIn[0]);
            await expect(subtitle).toHaveText(words.signingIn[1]);
          }
          answer();
          await expect(heading).toHaveText(words.failed[0]);
          await expect(subtitle).toHaveText(words.failed[1]);
          await expect(page).toHaveTitle(`${words.failed[0]} - DIY Accounting Submit`);
          await expect(page.locator(".status-error")).toHaveCount(1);
          await expect(page.locator(".status-error")).toContainText(words[reason]);
          await expect(page.locator(".auth-panel p")).toBeHidden();
          await expect(page.locator("#homeBtn")).toHaveCount(0);
          await page.locator("#signInAgain", { hasText: words.again[0] }).click();
          await expect(page).toHaveURL(`http://localhost:3000${words.again[1]}`);
        });
      }
    }
  }
});
