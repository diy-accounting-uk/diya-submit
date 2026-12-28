// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/submitVatCallback.browser.test.js

import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import { setTimeout as delay } from "timers/promises";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { servePageScripts } from "./hmrcFieldTableAssets.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

test.describe("VAT submission OAuth callback error persistence", () => {
  const GRANT_ID = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f";
  let callbackHtmlContent;
  let statusMessagesJs;
  let loadingSpinnerJs;
  let guardOnceJs;
  let tokenRequestBodies;

  test.beforeEach(() => {
    tokenRequestBodies = [];
  });

  test.beforeAll(async () => {
    callbackHtmlContent = fs.readFileSync(path.join(process.cwd(), "web/public/activities/submitVatCallback.html"), "utf-8");
    statusMessagesJs = fs.readFileSync(path.join(process.cwd(), "web/public/widgets/status-messages.js"), "utf-8");
    loadingSpinnerJs = fs.readFileSync(path.join(process.cwd(), "web/public/widgets/loading-spinner.js"), "utf-8");
    guardOnceJs = fs.readFileSync(path.join(process.cwd(), "web/public/lib/guard-once.js"), "utf-8");
  });

  async function setupRoutes(page, { tokenResponseStatus = 200, tokenResponseBody = { accessToken: "test-access-token" } } = {}) {
    await page.route("**/activities/submitVatCallback.html*", async (route) => {
      await route.fulfill({ status: 200, contentType: "text/html", body: callbackHtmlContent });
    });

    // Any page the user is sent back to (home, or the pending VAT submission activity)
    await page.route("**/index.html", async (route) => {
      await route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>home</title>" });
    });
    await page.route("**/hmrc/vat/submitVat.html", async (route) => {
      await route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>submitVat</title>" });
    });

    await page.route("**/*.js", async (route) => {
      const url = route.request().url();
      if (url.includes("/widgets/status-messages.js")) {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: statusMessagesJs });
      } else if (url.includes("/widgets/loading-spinner.js")) {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: loadingSpinnerJs });
      } else if (url.includes("/lib/guard-once.js")) {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: guardOnceJs });
      } else if (url.includes("/lib/auth-url-builder.js")) {
        await route.fulfill({
          status: 200,
          contentType: "application/javascript",
          body: `window.authUrlBuilder = { hmrcRedirectUri: () => Promise.resolve("http://localhost:3000/activities/submitVatCallback.html") };`,
        });
      } else if (url.endsWith("/submit.js")) {
        // Stand in for the real ES module: signal readiness and provide a minimal
        // fetchWithIdToken that delegates to the mocked /api/v1/hmrc/token route below.
        await route.fulfill({
          status: 200,
          contentType: "application/javascript",
          body: `
            window.fetchWithIdToken = window.fetch.bind(window);
            window.__submitReady__ = true;
            document.dispatchEvent(new CustomEvent("submit-ready"));
          `,
        });
      } else {
        await route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
      }
    });
    await servePageScripts(page);

    await page.route("**/submit.css", async (route) => {
      await route.fulfill({ status: 200, contentType: "text/css", body: "" });
    });

    await page.route("**/api/v1/hmrc/token", async (route) => {
      tokenRequestBodies.push(route.request().postDataJSON());
      await route.fulfill({
        status: tokenResponseStatus,
        contentType: "application/json",
        body: JSON.stringify(tokenResponseBody),
      });
    });
  }

  test("keeps a failed token exchange error on screen instead of redirecting it away", async ({ page }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem("oauth_state", "expected-state");
      sessionStorage.setItem("currentActivity", "/hmrc/vat/submitVat.html");
    });
    await setupRoutes(page, { tokenResponseStatus: 500, tokenResponseBody: { message: "HMRC unavailable" } });

    await page.goto("http://localhost:3000/activities/submitVatCallback.html?code=test-code&state=expected-state", {
      waitUntil: "domcontentloaded",
    });

    const errorMessage = page.locator(".status-message.status-error, .status-error");
    await expect(errorMessage).toBeVisible();
    await expect(errorMessage).toContainText("The connection failed. Nothing was sent. Technical detail: Failed to exchange token.");
    await expect(page.locator(".status-message")).toHaveCount(1);

    // The page must not have navigated away, and the message must still be present
    // after a delay long enough to read it.
    await delay(1000);
    expect(page.url()).toContain("submitVatCallback.html");
    await expect(errorMessage).toBeVisible();

    // The user gets an explicit way back to retry, rather than an automatic redirect.
    const navigationBtn = page.locator("#navigationBtn");
    await expect(navigationBtn).toHaveText("Back to submit VAT");

    // The message has a dismiss control consistent with the shared status widget.
    const closeButton = errorMessage.locator(".status-close-button");
    await expect(closeButton).toBeVisible();
    await closeButton.click();
    await expect(errorMessage).toHaveCount(0);
  });

  test("names the obligations activity when its token exchange is rejected", async ({ page }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem("oauth_state", "expected-state");
      sessionStorage.setItem("currentActivity", "/hmrc/vat/vatObligations.html");
    });
    await setupRoutes(page, {
      tokenResponseStatus: 401,
      tokenResponseBody: { message: "Upstream token endpoint rejected the token exchange", error: "invalid_client" },
    });

    await page.goto("http://localhost:3000/activities/submitVatCallback.html?code=test-code&state=expected-state", {
      waitUntil: "domcontentloaded",
    });

    const errorMessage = page.locator(".status-message.status-error, .status-error");
    await expect(errorMessage).toContainText("The connection failed. Nothing was sent.");
    await expect(errorMessage).not.toContainText("Submission failed");
    await expect(page.locator("#navigationBtn")).toHaveText("Back to VAT obligations");
  });

  test("redirects back to the pending activity after a successful token exchange", async ({ page }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem("oauth_state", "expected-state");
      sessionStorage.setItem("currentActivity", "/hmrc/vat/submitVat.html");
    });
    await setupRoutes(page, {
      tokenResponseStatus: 200,
      tokenResponseBody: {
        accessToken: GRANT_ID,
        hmrcGrantId: GRANT_ID,
        expiresIn: 14400,
        tokenType: "bearer",
        scope: "read:vat write:vat",
        hmrcAccount: "live",
      },
    });

    await page.goto("http://localhost:3000/activities/submitVatCallback.html?code=test-code&state=expected-state", {
      waitUntil: "domcontentloaded",
    });

    await page.waitForURL("**/hmrc/vat/submitVat.html", { timeout: 5000 });
    expect(page.url()).toContain("submitVat.html");
    expect(tokenRequestBodies).toEqual([{ code: "test-code", redirectUri: "http://localhost:3000/activities/submitVatCallback.html" }]);
    const stored = await page.evaluate(() => sessionStorage.getItem("hmrcGrantId"));
    expect(stored).toBe(GRANT_ID);
    expect(stored).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });

  const MCP_STATE = `mcp.${GRANT_ID}.secret`;

  test("returns a practice's agent grant to the practice page with the connected message", async ({ page }) => {
    await page.addInitScript((grantId) => sessionStorage.setItem("practiceHmrcGrantId", grantId), GRANT_ID);
    await setupRoutes(page);
    await page.route("**/api/v1/mcp/hmrc-grants/callback", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ state: "granted" }) });
    });
    await page.route("**/practice.html", async (route) => {
      await route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>practice</title>" });
    });

    await page.goto(`http://localhost:3000/activities/submitVatCallback.html?code=test-code&state=${MCP_STATE}`, {
      waitUntil: "domcontentloaded",
    });

    await expect(page.locator(".status-message")).toContainText("Connected to HMRC as an agent.");
    await page.waitForURL("**/practice.html", { timeout: 5000 });
  });

  test("keeps the chat message for an MCP grant the practice page did not start", async ({ page }) => {
    await setupRoutes(page);
    await page.route("**/api/v1/mcp/hmrc-grants/callback", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ state: "granted" }) });
    });

    await page.goto(`http://localhost:3000/activities/submitVatCallback.html?code=test-code&state=${MCP_STATE}`, {
      waitUntil: "domcontentloaded",
    });

    await expect(page.locator(".status-message")).toContainText("HMRC access granted. Go back to your chat to carry on.");
    await delay(1800);
    expect(page.url()).toContain("submitVatCallback.html");
  });

  const CALLBACK = "http://localhost:3000/activities/submitVatCallback.html";
  const GRANTED = { heading: "Connected to HMRC", subtitle: "Your HMRC authorisation is finished." };
  const REFUSED = { heading: "HMRC did not give access", subtitle: "HMRC sent you back with no authorisation." };
  const FAILED = { heading: "The connection to HMRC failed", subtitle: "We could not finish your HMRC authorisation." };

  async function expectOutcome(page, { heading, subtitle }) {
    await expect(page.locator("header h1")).toHaveText(heading);
    await expect(page.locator("header .subtitle")).toHaveText(subtitle);
    await expect(page).toHaveTitle(`${heading} - DIY Accounting Submit`);
    await expect(page.locator(".auth-panel p")).toBeHidden();
    await expect(page.locator("#navigationBtn")).toBeVisible();
    await expect(page.locator(".status-error")).toHaveCount(heading === GRANTED.heading ? 0 : 1);
  }

  for (const { outcome, query, token, expected } of [
    { outcome: "HMRC's sign-in is complete", query: "code=test-code&state=expected-state", token: 200, expected: GRANTED },
    { outcome: "HMRC refuses", query: "error=access_denied&state=expected-state", expected: REFUSED },
    { outcome: "HMRC sends another error", query: "error=server_error&state=expected-state", expected: REFUSED },
    { outcome: "HMRC sends no code", query: "state=expected-state", expected: FAILED },
    { outcome: "the state is another request's", query: "code=test-code&state=other-state", expected: FAILED },
    { outcome: "the code cannot be exchanged", query: "code=test-code&state=expected-state", token: 500, expected: FAILED },
  ]) {
    test(`the heading follows the outcome when ${outcome}`, async ({ page }) => {
      await page.addInitScript(() => sessionStorage.setItem("oauth_state", "expected-state"));
      await setupRoutes(page, {
        tokenResponseStatus: token,
        tokenResponseBody: token === 200 ? { hmrcGrantId: GRANT_ID } : { message: "HMRC unavailable" },
      });
      await page.goto(`${CALLBACK}?${query}`, { waitUntil: "domcontentloaded" });
      await expectOutcome(page, expected);
    });
  }

  test("the address opened again with no code goes to the form that waits for the sign-in", async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("currentActivity", "/hmrc/vat/submitVat.html"));
    await setupRoutes(page);
    await page.goto(CALLBACK);
    await page.waitForURL("**/hmrc/vat/submitVat.html");
    expect(tokenRequestBodies).toEqual([]);
  });

  test("the address opened again with nothing waiting says so, and gives the receipts", async ({ page }) => {
    await setupRoutes(page);
    await page.goto(CALLBACK);
    await expect(page.locator("header h1")).toHaveText("This page has nothing left to do");
    await expect(page.locator("header .subtitle")).toHaveText("It finishes a sign-in to HMRC, and no sign-in is waiting for it.");
    await expect(page.locator(".auth-panel")).toContainText("If you filed a return, your receipts show whether HMRC has it.");
    await expect(page.getByRole("link", { name: "See your receipts" })).toHaveAttribute("href", "/hmrc/receipt/receipts.html");
    await expect(page.locator("#navigationBtn")).toHaveText("Go to the home page");
    await expect(page.locator(".status-error")).toHaveCount(0);
    expect(tokenRequestBodies).toEqual([]);
  });

  for (const { outcome, query, answer, practice, expected } of [
    { outcome: "is granted", query: "code=test-code", answer: { status: 200 }, expected: GRANTED },
    { outcome: "is granted to a practice", query: "code=test-code", answer: { status: 200 }, practice: true, expected: GRANTED },
    { outcome: "is refused", query: "error=access_denied", expected: REFUSED },
    { outcome: "cannot be saved", query: "code=test-code", answer: { status: 500 }, expected: FAILED },
    { outcome: "gets no answer", query: "code=test-code", expected: FAILED },
  ]) {
    test(`the heading follows the outcome when a grant that a chat or a practice started ${outcome}`, async ({ page }) => {
      if (practice) await page.addInitScript((grantId) => sessionStorage.setItem("practiceHmrcGrantId", grantId), GRANT_ID);
      await setupRoutes(page);
      await page.route("**/api/v1/mcp/hmrc-grants/callback", (route) =>
        answer ? route.fulfill({ ...answer, contentType: "application/json", body: "{}" }) : route.abort(),
      );
      await page.goto(`${CALLBACK}?${query}&state=${MCP_STATE}`, { waitUntil: "domcontentloaded" });
      await expectOutcome(page, expected);
    });
  }

  for (const { error, state, message } of [
    { error: "access_denied", state: "expected-state", message: "You did not give access. Nothing was sent." },
    { error: "access_denied", state: MCP_STATE, message: "You did not give access. Nothing was sent. Ask the chat for a new HMRC link." },
    { error: "server_error", state: "expected-state", message: "OAuth error: server_error" },
    { error: "server_error", state: MCP_STATE, message: "HMRC did not grant access (server_error). Ask the chat for a new HMRC link." },
  ]) {
    test(`the message is "${message}" for ${error}`, async ({ page }) => {
      await setupRoutes(page);
      await page.goto(`${CALLBACK}?error=${error}&state=${state}`, { waitUntil: "domcontentloaded" });
      await expect(page.locator(".status-error .status-message-content")).toHaveText(message);
    });
  }

  test("the heading says that the page connects while the code is exchanged", async ({ page }) => {
    await page.addInitScript(() => sessionStorage.setItem("oauth_state", "expected-state"));
    await setupRoutes(page);
    await page.route("**/api/v1/hmrc/token", () => {});
    await page.goto(`${CALLBACK}?code=test-code&state=expected-state`, { waitUntil: "domcontentloaded" });
    await expect(page.locator(".status-message")).toContainText("Exchanging authorisation code");
    await expect(page.locator("header h1")).toHaveText("Connecting to HMRC");
    await expect(page.locator(".auth-panel p")).toBeVisible();
  });
});
