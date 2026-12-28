// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/finalDeclarationSignIn.browser.test.js
// The final declaration around HMRC's sign-in: what the person sees, and that a declaration goes to HMRC once or
// not at all, with the figures, the year and the person that they confirmed.

import { test, expect } from "@playwright/test";
import { HMRC_SCOPE } from "./itsaSentRequests.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const PAGE = "/hmrc/itsa/finalDeclaration.html";
const RETRIEVE_KEY = "pendingFinalDeclarationRetrieveRequest";
const SUBMIT_KEY = "pendingFinalDeclarationSubmitRequest";
const NOTHING_SENT = "Nothing was sent to HMRC.";
const PASS = { bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 };
const GRANT_ID = "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f";

const FIRST = { nino: "QQ123456C", taxYear: "2024-25", calculationId: "4557ecb5-fd32-48cc-81f5-e6acd1099f3c", total: 1111.11 };
const SECOND = { nino: "AB654321A", taxYear: "2023-24", calculationId: "f2e1d0c9-b8a7-4655-9433-221100ffeedd", total: 2222.22 };

const calculationOf = ({ calculationId, total }, calculationType = "intent-to-finalise") => ({
  metadata: { calculationId, calculationType },
  inputs: { incomeSources: { businessIncomeSources: [{ incomeSourceId: "XAIS12345678901", incomeSourceType: "self-employment" }] } },
  calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: total, incomeTax: { totalIncomeTaxDue: total } } },
});

function heldBack() {
  let release;
  const released = new Promise((resolve) => (release = resolve));
  return { released, release };
}

// The site with HMRC's answers set by the test: each may be an object, or a function that answers the route itself.
async function serve(page, { calculation, declaration, losses, adjustments, token, bundles = () => [PASS] } = {}) {
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles: bundles() };
      if (url.pathname === "/api/v1/hmrc/token") return { hmrcGrantId: GRANT_ID, scope: HMRC_SCOPE };
      return undefined;
    },
  });
  await page.addInitScript(() => (window.RTCPeerConnection = undefined));
  await page.route("https://api.ipify.org/**", (route) => route.fulfill({ json: { ip: "203.0.113.7" } }));
  if (token) await page.route("**/api/v1/hmrc/token", token);
  const declared = [];
  await page.route("**/api/v1/hmrc/itsa/**", async (route) => {
    const request = route.request();
    const { pathname, href } = new URL(request.url());
    if (pathname.endsWith("/final-declaration")) {
      if (request.headers()["x-initial-request"] === "true") declared.push(request.postDataJSON());
      if (declaration) return declaration(route);
      return route.fulfill({ json: { receiptId: "2026-12-26T10:00:00.000Z-receipt" } });
    }
    if (pathname.endsWith("/calculation")) {
      if (calculation) return calculation(route);
      return route.fulfill({ json: calculationOf(href.includes(SECOND.calculationId) ? SECOND : FIRST) });
    }
    if (losses && pathname.includes("losses")) return losses(route);
    if (adjustments && pathname.endsWith("/tax-liability-adjustments")) return adjustments(route);
    return route.fulfill({ status: 404, json: { message: "Not found" } });
  });
  return declared;
}

async function openPage(page, { permitted = true, query = "" } = {}) {
  await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
  await page.evaluate(
    ([grantId, scope]) => {
      localStorage.setItem("consent.analytics", "declined");
      if (!grantId) return;
      sessionStorage.setItem("hmrcGrantId", grantId);
      sessionStorage.setItem("hmrcTokenScope", scope);
    },
    [permitted ? GRANT_ID : null, HMRC_SCOPE],
  );
  await page.goto(`${SITE_ORIGIN}${PAGE}${query}`, { waitUntil: "load" });
}

async function retrieve(page, { nino, taxYear, calculationId }) {
  await page.fill("#nino", nino);
  await page.selectOption("#taxYear", taxYear);
  await page.fill("#calculationId", calculationId);
  await page.locator("#retrieveBtn").click();
}

async function comeBackFromHmrc(page) {
  await page.waitForURL(/\/oauth\/authorize/);
  const state = new URL(page.url()).searchParams.get("state");
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-1", state })}`);
  await page.waitForURL(`**${PAGE}`);
}

const withdrawPermission = (page) =>
  page.evaluate(() => {
    sessionStorage.removeItem("hmrcGrantId");
    sessionStorage.removeItem("hmrcTokenScope");
  });

// The person confirms a calculation, and the permission has gone when they press the button.
async function confirmWithNoPermission(page, filing) {
  await retrieve(page, filing);
  await expect(page.locator("#declarationContainer")).toBeVisible();
  await expect(page.locator("#businessesList table")).toBeVisible();
  await page.check("#declarationTick");
  await withdrawPermission(page);
  await page.locator("#submitDeclarationBtn").click();
}

const status = (page) => page.locator("#statusMessagesContainer");
const sentFor = ({ nino, taxYear, calculationId, total }) =>
  expect.objectContaining({ nino, taxYear, calculationId, totalIncomeTaxAndNicsDue: total });

test("a second press of Retrieve cannot put another calculation under a declaration that is ticked", async ({ page }) => {
  const late = heldBack();
  let reads = 0;
  await serve(page, {
    calculation: async (route) => {
      reads += 1;
      if (route.request().url().includes(SECOND.calculationId)) await late.released;
      await route.fulfill({ json: calculationOf(route.request().url().includes(SECOND.calculationId) ? SECOND : FIRST) });
    },
  });
  await openPage(page);
  await retrieve(page, SECOND);
  await expect.poll(() => reads).toBe(1);
  await page.fill("#calculationId", FIRST.calculationId);
  await page.locator("#itsaFinalDeclarationRetrieveForm").evaluate((form) => form.requestSubmit());
  await expect(page.locator("#retrieveBtn")).toBeDisabled();
  late.release();
  await expect(page.locator("#calculationCopy")).toContainText("2,222.22");
  await page.waitForLoadState("networkidle");
  expect(reads).toBe(1);
});

test("while the declaration goes on the return from HMRC, no other calculation can be read or declared", async ({ page }) => {
  const answer = heldBack();
  const declared = await serve(page, {
    declaration: async (route) => {
      await answer.released;
      await route.fulfill({ json: { receiptId: "2026-12-26T10:00:00.000Z-receipt" } });
    },
  });
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await comeBackFromHmrc(page);
  await expect.poll(() => declared.length).toBe(1);
  await expect(page.locator("#retrieveForm")).toBeHidden();
  answer.release();
  await expect(page.locator("#finalDeclarationResults")).toBeVisible();
  expect(declared).toEqual([sentFor(FIRST)]);
});

test("a declaration that fails on the return from HMRC gives the form back", async ({ page }) => {
  const declared = await serve(page, {
    declaration: (route) => route.fulfill({ status: 500, json: { message: "HMRC is not available" } }),
  });
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await comeBackFromHmrc(page);
  await expect(page.locator("#failureDetail")).toBeVisible();
  await expect(page.locator("#retrieveForm")).toBeVisible();
  await expect(page.locator("#calculationId")).toHaveValue(FIRST.calculationId);
  expect(declared).toHaveLength(1);
});

test("a final calculation read again after a declaration that failed is still a final calculation", async ({ page }) => {
  let metadataType = "intent-to-finalise";
  await serve(page, {
    calculation: (route) => route.fulfill({ json: calculationOf(FIRST, metadataType) }),
    declaration: (route) => route.fulfill({ status: 500, json: { message: "HMRC is not available" } }),
  });
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await comeBackFromHmrc(page);
  await expect(page.locator("#failureDetail")).toBeVisible();
  metadataType = "in-year";
  await page.locator("#retrieveBtn").click();
  await comeBackFromHmrc(page);
  await expect(page.locator("#declarationSection")).toBeVisible();
});

test("a reload after a declaration that was made while the loss positions loaded does not say that nothing was sent", async ({ page }) => {
  const declared = await serve(page, { losses: () => {} });
  await openPage(page, { permitted: false });
  await retrieve(page, FIRST);
  await comeBackFromHmrc(page);
  await page.check("#declarationTick");
  await page.locator("#submitDeclarationBtn").click();
  await expect(page.locator("#finalDeclarationResults")).toBeVisible();
  await page.reload({ waitUntil: "load" });
  await expect(page.locator("#nino")).toHaveValue(FIRST.nino);
  await expect(status(page)).not.toContainText(NOTHING_SENT);
  expect(declared).toHaveLength(1);
});

for (const [arrival, permitted] of [
  ["read with the permission held", true],
  ["read on the return from HMRC", false],
]) {
  test(`a calculation ${arrival} shows no spinner and no waiting message while HMRC still works on the loss positions`, async ({
    page,
  }) => {
    let polls = 0;
    let lossesAnswered = false;
    let adjustmentsAnswered = false;
    const working = (route) => {
      polls += 1;
      return route.fulfill({ status: 202, headers: { "x-request-id": "still-working" }, json: {} });
    };
    const noneHeld = (route) => route.fulfill({ status: 404, json: { message: "Not found" } });
    await serve(page, {
      losses: (route) => (lossesAnswered ? noneHeld(route) : working(route)),
      adjustments: (route) => (adjustmentsAnswered ? noneHeld(route) : working(route)),
    });
    await openPage(page, { permitted });
    await retrieve(page, FIRST);
    if (!permitted) await comeBackFromHmrc(page);

    await expect(page.locator("#calculationCopy")).toContainText("1,111.11");
    await expect.poll(() => polls).toBeGreaterThanOrEqual(2);
    await expect(page.locator("#businessesList")).toHaveText("Loading the loss position for each business...");
    await expect(page.locator("#taxLiabilityAdjustmentLine")).toHaveText("Checking for a tax liability adjustment...");
    await expect(page.locator("#loadingSpinner")).toBeHidden();
    await expect(status(page).locator(".status-message")).toHaveCount(0);

    lossesAnswered = true;
    await expect(page.locator("#businessesList table")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("#taxLiabilityAdjustmentLine")).toHaveText("Checking for a tax liability adjustment...");
    adjustmentsAnswered = true;
    await expect(page.locator("#taxLiabilityAdjustmentLine")).toHaveText("No tax liability adjustment is recorded for this tax year.", {
      timeout: 10_000,
    });
  });
}

test("the tick turns Submit on only while the account has a token, and a token turns it on only with the tick", async ({ page }) => {
  let tokensRemaining = 0;
  await serve(page, { bundles: () => [{ ...PASS, tokensRemaining }] });
  await openPage(page);
  await retrieve(page, FIRST);
  const submit = page.locator("#submitDeclarationBtn");
  const cost = page.locator("#submissionCost");
  const readTokens = (count) => {
    tokensRemaining = count;
    return page.evaluate(() => window.dispatchEvent(new CustomEvent("bundle-changed")));
  };
  await expect(page.locator("#declarationSection")).toBeVisible();
  await expect(cost).toContainText("You have no tokens left.");
  await page.check("#declarationTick");
  await expect(submit).toBeDisabled();

  await readTokens(2);
  await expect(cost).toContainText("You have 2 left.");
  await expect(submit).toBeEnabled();

  await page.uncheck("#declarationTick");
  await readTokens(0);
  await expect(cost).toContainText("You have no tokens left.");
  await readTokens(2);
  await expect(cost).toContainText("You have 2 left.");
  await expect(submit).toBeDisabled();
});

test("a declaration refused for want of a token leaves Submit off", async ({ page }) => {
  let tokensRemaining = 1;
  await serve(page, {
    bundles: () => [{ ...PASS, tokensRemaining }],
    declaration: (route) => {
      tokensRemaining = 0;
      return route.fulfill({ status: 403, json: { reason: "tokens_exhausted", message: "No tokens left" } });
    },
  });
  await openPage(page);
  await retrieve(page, FIRST);
  await page.check("#declarationTick");
  await page.waitForTimeout(5100);
  await page.locator("#submitDeclarationBtn").click();
  await expect(page.locator("#submissionCost")).toContainText("You have no tokens left.");
  await expect(page.locator("#submitDeclarationBtn")).toBeDisabled();
});

test("the spinner of a declaration stays when the loss positions load during it", async ({ page }) => {
  const lossesHeld = heldBack();
  const declarationHeld = heldBack();
  const declared = await serve(page, {
    losses: async (route) => {
      await lossesHeld.released;
      await route.fulfill({ status: 404, json: { message: "Not found" } });
    },
    declaration: async (route) => {
      await declarationHeld.released;
      await route.fulfill({ json: { receiptId: "2026-12-26T10:00:00.000Z-receipt" } });
    },
  });
  await openPage(page);
  await retrieve(page, FIRST);
  await expect(page.locator("#declarationContainer")).toBeVisible();
  await page.check("#declarationTick");
  await page.locator("#submitDeclarationBtn").click();
  await expect.poll(() => declared.length).toBe(1);
  lossesHeld.release();
  await expect(page.locator("#taxLiabilityAdjustmentLine")).toHaveText("No tax liability adjustment is recorded for this tax year.");
  await expect(page.locator("#loadingSpinner")).toBeVisible();
  await expect(status(page)).toContainText("Sending the final declaration to HMRC...");
  declarationHeld.release();
  await expect(page.locator("#finalDeclarationResults")).toBeVisible();
  await expect(page.locator("#loadingSpinner")).toBeHidden();
});

test("a figure that changed during HMRC's sign-in asks for a fresh calculation", async ({ page }) => {
  await serve(page, {
    declaration: (route) =>
      route.fulfill({ status: 400, json: { message: "RULE_RECENT_SUBMISSIONS_EXIST: More recent submissions exist" } }),
  });
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await comeBackFromHmrc(page);
  await expect(page.locator("#recentSubmissionsChanged")).toBeVisible();
  await expect(page.locator("#recentSubmissionsChanged a")).toHaveAttribute("href", "taxCalculation.html");
});

test("the final calculation stays a final calculation after HMRC's sign-in", async ({ page }) => {
  await serve(page, { calculation: (route) => route.fulfill({ json: calculationOf(FIRST, "in-year") }) });
  const { nino, taxYear, calculationId } = FIRST;
  await openPage(page, {
    permitted: false,
    query: `?${new URLSearchParams({ nino, taxYear, calculationId, calculationType: "intent-to-finalise" })}`,
  });
  await page.locator("#retrieveBtn").click();
  await comeBackFromHmrc(page);
  await expect(page.locator("#declarationSection")).toBeVisible();
  await expect(page.locator("#notReadyForDeclaration")).toBeHidden();
});

test("a calculation typed over the one that the link carried is judged by its own type", async ({ page }) => {
  await serve(page, { calculation: (route) => route.fulfill({ json: calculationOf(SECOND, "in-year") }) });
  const { nino, taxYear, calculationId } = FIRST;
  await openPage(page, { query: `?${new URLSearchParams({ nino, taxYear, calculationId, calculationType: "intent-to-finalise" })}` });
  await retrieve(page, SECOND);
  await expect(page.locator("#notReadyForDeclaration")).toBeVisible();
  await expect(page.locator("#declarationSection")).toBeHidden();
});

for (const [name, press] of [
  ["Retrieve", (page) => retrieve(page, FIRST)],
  ["the declaration", (page) => confirmWithNoPermission(page, FIRST)],
]) {
  test(`${name}: a browser with no room to keep the request says so, and leaves for HMRC with nothing`, async ({ page }) => {
    const declared = await serve(page);
    await openPage(page, { permitted: name !== "Retrieve" });
    await page.evaluate(
      (keys) => {
        const setItem = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (keys.includes(key)) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
          return setItem.call(this, key, value);
        };
      },
      [RETRIEVE_KEY, SUBMIT_KEY],
    );
    await press(page);
    await expect(status(page)).toContainText("Submit could not start the HMRC sign-in");
    await expect(page.locator("#loadingSpinner")).toBeHidden();
    expect(new URL(page.url()).pathname).toBe(PAGE);
    expect(await page.evaluate((keys) => keys.map((key) => sessionStorage.getItem(key)), [RETRIEVE_KEY, SUBMIT_KEY])).toEqual([null, null]);
    expect(declared).toEqual([]);
  });
}

test("a first send with no permission goes once, with what was confirmed, on the return from HMRC", async ({ page }) => {
  const declared = await serve(page);
  await openPage(page, { permitted: false });
  await retrieve(page, FIRST);
  await comeBackFromHmrc(page);
  await expect(page.locator("#declarationContainer")).toBeVisible();
  expect(declared).toEqual([]);
  await page.check("#declarationTick");
  await withdrawPermission(page);
  await page.locator("#submitDeclarationBtn").click();
  await comeBackFromHmrc(page);
  await expect(page.locator("#finalDeclarationResults")).toBeVisible();
  await expect(page.locator("#finalDeclarationResults")).toContainText("£1,111.11");
  await expect(page.locator("#retrieveForm")).toBeHidden();
  expect(declared).toEqual([sentFor(FIRST)]);
  await page.reload({ waitUntil: "networkidle" });
  expect(declared).toHaveLength(1);
});

test("a second request, after the first one's sign-in was left, goes alone", async ({ page }) => {
  const declared = await serve(page);
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await page.waitForURL(/\/oauth\/authorize/);
  const firstState = new URL(page.url()).searchParams.get("state");
  await openPage(page);
  await expect(status(page)).toContainText(NOTHING_SENT);
  await confirmWithNoPermission(page, SECOND);
  await page.waitForURL(/\/oauth\/authorize/);
  const secondUrl = page.url();
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-1", state: firstState })}`);
  await expect(page.locator("main")).toContainText("Invalid OAuth state");
  expect(declared).toEqual([]);
  const state = new URL(secondUrl).searchParams.get("state");
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-2", state })}`);
  await page.waitForURL(`**${PAGE}`);
  await expect(page.locator("#finalDeclarationResults")).toBeVisible();
  expect(declared).toEqual([sentFor(SECOND)]);
});

test("Back from HMRC brings the page with nothing waiting, and the declaration is made again to be sent", async ({ page }) => {
  const declared = await serve(page);
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await page.waitForURL(/\/oauth\/authorize/);
  await page.goBack({ waitUntil: "load" });
  await expect(status(page)).toContainText(NOTHING_SENT);
  await expect(page.locator("#calculationId")).toHaveValue(FIRST.calculationId);
  await expect(page.locator("#loadingSpinner")).toBeHidden();
  expect(declared).toEqual([]);
});

test("Back after the send sends nothing more", async ({ page }) => {
  const declared = await serve(page);
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await comeBackFromHmrc(page);
  await expect(page.locator("#finalDeclarationResults")).toBeVisible();
  for (let step = 0; step < 3; step += 1) {
    await page.goBack({ waitUntil: "load" });
    await page.waitForLoadState("networkidle");
  }
  await page.goForward({ waitUntil: "load" });
  await page.waitForLoadState("networkidle");
  expect(declared).toHaveLength(1);
});

test("a copy of the tab made while HMRC's sign-in is open sends nothing, and the first tab still sends once", async ({ page, context }) => {
  const declared = await serve(page);
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await page.waitForURL(/\/oauth\/authorize/);
  const signInUrl = page.url();
  await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
  const kept = await page.evaluate(() => ({ ...sessionStorage }));
  expect(kept[SUBMIT_KEY]).toContain(FIRST.calculationId);

  const copy = await context.newPage();
  const declaredByCopy = await serve(copy);
  await copy.goto(`${SITE_ORIGIN}/submit.version.txt`);
  await copy.evaluate((entries) => Object.entries(entries).forEach(([key, value]) => sessionStorage.setItem(key, value)), kept);
  await copy.goto(`${SITE_ORIGIN}${PAGE}`);
  await expect(status(copy)).toContainText(NOTHING_SENT);
  await copy.waitForLoadState("networkidle");
  expect(declaredByCopy).toEqual([]);

  await page.goto(signInUrl);
  await comeBackFromHmrc(page);
  await expect(page.locator("#finalDeclarationResults")).toBeVisible();
  expect(declared).toEqual([sentFor(FIRST)]);
});

test("a browser that lost the tab's storage while HMRC was open sends nothing", async ({ page }) => {
  const declared = await serve(page);
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await page.waitForURL(/\/oauth\/authorize/);
  const state = new URL(page.url()).searchParams.get("state");
  await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
  await page.evaluate(() => sessionStorage.clear());
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-1", state })}`);
  await expect(page.locator("main")).toContainText("Invalid OAuth state");
  await page.goto(`${SITE_ORIGIN}${PAGE}`, { waitUntil: "networkidle" });
  expect(declared).toEqual([]);
});

test("a session that ends during HMRC's sign-in leaves the declaration unsent, and the page says so", async ({ page }) => {
  const declared = await serve(page, { token: (route) => route.fulfill({ status: 401, json: { message: "Unauthorized" } }) });
  await openPage(page);
  await confirmWithNoPermission(page, FIRST);
  await page.waitForURL(/\/oauth\/authorize/);
  const state = new URL(page.url()).searchParams.get("state");
  await page.goto(`${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams({ code: "code-1", state })}`);
  await page.waitForLoadState("networkidle");
  await page.goto(`${SITE_ORIGIN}${PAGE}`);
  await expect(status(page)).toContainText(NOTHING_SENT);
  await expect(page.locator("#calculationId")).toHaveValue(FIRST.calculationId);
  await page.waitForLoadState("networkidle");
  expect(declared).toEqual([]);
});
