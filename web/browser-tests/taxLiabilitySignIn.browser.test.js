// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/taxLiabilitySignIn.browser.test.js
// The tax liability adjustments, walked by a person who must sign in to HMRC between the check page and the send: what
// HMRC gets, how often, and what the person sees when the return is slow, refused, repeated or never finished.

import { test, expect } from "@playwright/test";
import { HMRC_SCOPE } from "./itsaSentRequests.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const PAGE_PATH = "/hmrc/itsa/taxLiabilityAdjustments.html";
const API_PATH = "/api/v1/hmrc/itsa/tax-liability-adjustments";
const GRANT_ID = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f";
const PASS = { bundles: [{ bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 }] };
const ONE_PERSON = { nino: "QQ123456C", taxYear: "2024-25" };
const ANOTHER_PERSON = { nino: "AB123456C", taxYear: "2023-24" };
const NOTHING_SENT = "Nothing was sent to HMRC. Your request waited for the HMRC sign-in, and Submit no longer holds it.";

const decreaseOf = (incomeTax) => ({ carryBackLossesDecrease: { incomeTax } });

// The site with HMRC's answers in the test's hands. sent is each write in the order it went.
async function serve(page) {
  await serveRealSite(page, { signedIn: true });
  const server = {
    sent: [],
    answerPass: (route) => route.fulfill({ json: PASS }),
    answerRead: (route) => route.fulfill({ json: decreaseOf(50) }),
    answerWrite: (route) => route.fulfill({ json: { correlationId: "c-1" } }),
  };
  await page.route(
    (url) => url.pathname.startsWith("/api/"),
    (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.pathname === "/api/v1/bundle") return server.answerPass(route);
      if (url.pathname === "/api/v1/hmrc/token") return route.fulfill({ json: { hmrcGrantId: GRANT_ID, scope: HMRC_SCOPE } });
      if (url.pathname !== API_PATH) return route.fulfill({ json: {} });
      if (request.method() === "GET") return server.answerRead(route, url.searchParams);
      const { nino, taxYear, carryBackLossesDecrease } = request.postDataJSON();
      server.sent.push({ method: request.method(), nino, taxYear, carryBackLossesDecrease });
      return server.answerWrite(route);
    },
  );
  await page.goto(`${SITE_ORIGIN}${PAGE_PATH}`, { waitUntil: "load" });
  await page.evaluate(() => localStorage.setItem("consent.analytics", "declined"));
  return server;
}

const givePermission = (page) =>
  page.evaluate(
    ([grantId, scope]) => {
      sessionStorage.setItem("hmrcGrantId", grantId);
      sessionStorage.setItem("hmrcTokenScope", scope);
    },
    [GRANT_ID, HMRC_SCOPE],
  );

async function load(page, { nino, taxYear }) {
  await page.fill("#nino", nino);
  await page.selectOption("#taxYear", taxYear);
  await page.click("#loadBtn");
}

async function checkDecrease(page, incomeTax) {
  await page.fill("#incomeTax", incomeTax);
  await page.click("#saveBtn");
  await page.locator("#checkPage input[type=checkbox]").check();
}

/** Loads and checks with a permission that is gone when the person files. */
async function checkWithNoPermission(page, incomeTax) {
  await givePermission(page);
  await load(page, ONE_PERSON);
  await checkDecrease(page, incomeTax);
  await page.evaluate(() => window.hmrcScopeCheck.clearHmrcToken());
}

const fileIt = (page) => page.click("#itsaCheckFileBtn");

async function leaveForSignIn(page) {
  await page.waitForURL(/\/oauth\/authorize/);
  return new URL(page.url()).searchParams.get("state");
}

async function comeBack(page, state) {
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-1", state })}`);
  await page.waitForURL(`**${PAGE_PATH}`);
}

const status = (page) => page.locator("#statusMessagesContainer");
const sentOnce = (server) => expect.poll(() => server.sent.length, { timeout: 15_000 }).toBe(1);

test("a first send with no permission goes once on the return, and a reload sends nothing more", async ({ page }) => {
  const server = await serve(page);
  await checkWithNoPermission(page, "600");
  await fileIt(page);
  await comeBack(page, await leaveForSignIn(page));
  await expect(page.locator("#adjustmentsResults")).toContainText("Tax liability adjustment saved", { timeout: 15_000 });
  await page.reload({ waitUntil: "networkidle" });
  expect(server.sent).toEqual([{ method: "PUT", ...ONE_PERSON, ...decreaseOf(600) }]);
});

test("a request whose sign-in was left is never sent, and the next one goes with its own figures", async ({ page }) => {
  const server = await serve(page);
  await checkWithNoPermission(page, "111");
  await fileIt(page);
  await leaveForSignIn(page);
  await page.goto(`${SITE_ORIGIN}${PAGE_PATH}`);
  await expect(status(page)).toContainText(NOTHING_SENT);
  await expect(page.locator("#incomeTax")).toHaveValue("111");

  await checkDecrease(page, "222");
  await fileIt(page);
  await comeBack(page, await leaveForSignIn(page));
  await sentOnce(server);
  expect(server.sent).toEqual([{ method: "PUT", ...ONE_PERSON, ...decreaseOf(222) }]);
});

test("a reload while the return is still starting sends nothing and puts the figures back", async ({ page }) => {
  const server = await serve(page);
  await checkWithNoPermission(page, "600");
  await fileIt(page);
  const state = await leaveForSignIn(page);
  // The page asks for the person's passes before it sends, and here it waits for the answer.
  const waiting = [];
  server.answerPass = (route) => waiting.push(route);
  await comeBack(page, state);
  await expect(page.locator("#loadingSpinner")).toBeVisible();
  await expect(page.locator("#loadBtn")).toBeDisabled();
  // The page that is left can ask again, and an answer would let it send. So no pass is answered until it is gone.
  waiting.length = 0;
  await page.reload({ waitUntil: "commit" });
  server.answerPass = (route) => route.fulfill({ json: PASS });
  await Promise.all(waiting.map((route) => server.answerPass(route).catch(() => {})));
  await expect(status(page)).toContainText(NOTHING_SENT);
  await expect(page.locator("#incomeTax")).toHaveValue("600");
  await page.waitForLoadState("networkidle");
  expect(server.sent).toEqual([]);
});

test("a slow load on the return cannot take the place of another person's figures", async ({ page }) => {
  const server = await serve(page);
  await load(page, ANOTHER_PERSON);
  const state = await leaveForSignIn(page);
  let answerLate;
  server.answerRead = (route, asked) => {
    if (asked.get("nino") !== ANOTHER_PERSON.nino) return route.fulfill({ json: decreaseOf(7) });
    answerLate = () => route.fulfill({ json: decreaseOf(999) });
    return undefined;
  };
  await comeBack(page, state);
  await expect.poll(() => Boolean(answerLate), { timeout: 15_000 }).toBe(true);

  await page.fill("#nino", ONE_PERSON.nino);
  await page.selectOption("#taxYear", ONE_PERSON.taxYear);
  await expect(page.locator("#loadBtn")).toBeDisabled();
  await page.locator("#nino").press("Enter");
  await answerLate();
  await expect(page.locator("#incomeTax")).toHaveValue("999");
  await page.click("#saveBtn");
  await expect(page.locator("#checkPage")).toContainText(ANOTHER_PERSON.nino);
});

test("the person can load again once a load has its answer", async ({ page }) => {
  const server = await serve(page);
  server.answerRead = (route) => route.fulfill({ status: 500, json: { message: "HMRC did not answer" } });
  await givePermission(page);
  await load(page, ONE_PERSON);
  await expect(status(page)).toContainText("Failed to load tax liability adjustments");
  await expect(page.locator("#loadBtn")).toBeEnabled();
});

for (const [cause, breakSignIn] of [
  [
    "the browser's storage is full",
    () => {
      Storage.prototype.setItem = () => {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      };
    },
  ],
  [
    "the sign-in's address cannot be made",
    () => {
      window.authUrlBuilder.buildHmrcAuthUrl = () => Promise.reject(new TypeError("Failed to fetch"));
    },
  ],
]) {
  test(`when ${cause}, the page says that nothing was sent, and the person can press again`, async ({ page }) => {
    const server = await serve(page);
    await checkWithNoPermission(page, "600");
    await page.evaluate(breakSignIn);
    await fileIt(page);
    await expect(status(page)).toContainText("Nothing was sent to HMRC. Submit could not start the HMRC sign-in.");
    await expect(page.locator("#loadingSpinner")).toBeHidden();
    await expect(page.locator("#itsaCheckFileBtn")).toBeEnabled();
    expect(await page.evaluate(() => sessionStorage.getItem("pendingAdjustmentsSaveRequest"))).toBeNull();
    expect(server.sent).toEqual([]);
  });
}

test.describe("a deletion", () => {
  const notHeld = (route) =>
    route.fulfill({
      status: 404,
      json: {
        message: "Not found for the specified query",
        hmrcResponseCode: 404,
        responseBody: { code: "MATCHING_RESOURCE_NOT_FOUND", message: "Matching resource not found" },
      },
    });
  const NONE_HELD = "HMRC has no tax liability adjustments on file yet for this tax year.";

  test("of what HMRC no longer holds says that HMRC has none", async ({ page }) => {
    const server = await serve(page);
    server.answerWrite = notHeld;
    await givePermission(page);
    await load(page, ONE_PERSON);
    await checkDecrease(page, "0");
    await fileIt(page);
    await expect(status(page)).toContainText(NONE_HELD, { timeout: 15_000 });
    await expect(page.locator("#failureDetail")).toHaveCount(0);
    await expect(page.locator("#adjustmentsEditForm")).toBeVisible();
    await expect(page.locator("#checkPage")).toBeHidden();
    expect(server.sent).toHaveLength(1);
  });

  test("on the return, of what HMRC no longer holds, says that HMRC has none", async ({ page }) => {
    const server = await serve(page);
    server.answerWrite = notHeld;
    await checkWithNoPermission(page, "0");
    await fileIt(page);
    await comeBack(page, await leaveForSignIn(page));
    await expect(status(page)).toContainText(NONE_HELD, { timeout: 15_000 });
    await expect(page.locator("#failureDetail")).toHaveCount(0);
    expect(server.sent).toEqual([{ method: "DELETE", ...ONE_PERSON, carryBackLossesDecrease: undefined }]);
  });
});

test.describe("the figures of a send that fails on the return", () => {
  test("are in the form when the person has no pass, and nothing was sent", async ({ page }) => {
    const server = await serve(page);
    await checkWithNoPermission(page, "600");
    await fileIt(page);
    const state = await leaveForSignIn(page);
    server.answerPass = (route) => route.fulfill({ json: { bundles: [] } });
    await comeBack(page, state);
    await expect(status(page)).toContainText("You need a pass for this");
    await expect(page.locator("#adjustmentsEditForm")).toBeVisible();
    await expect(page.locator("#incomeTax")).toHaveValue("600");
    expect(server.sent).toEqual([]);
  });

  test("are in the form when HMRC refuses it, and the panel says so", async ({ page }) => {
    const server = await serve(page);
    await checkWithNoPermission(page, "600");
    await fileIt(page);
    const state = await leaveForSignIn(page);
    server.answerWrite = (route) =>
      route.fulfill({
        status: 400,
        json: { message: "HMRC refused", hmrcResponseCode: 400, responseBody: { code: "RULE_TAX_YEAR_NOT_ENDED", message: "Not ended" } },
      });
    await comeBack(page, state);
    await expect(page.locator("#failureDetail")).toContainText("Your figures are still in the form.", { timeout: 15_000 });
    await expect(page.locator("#adjustmentsEditForm")).toBeVisible();
    await expect(page.locator("#incomeTax")).toHaveValue("600");
    expect(server.sent).toHaveLength(1);
  });
});
