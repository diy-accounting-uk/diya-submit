// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/companyTaxReturnWayBack.browser.test.js
//
// The way from the Company Tax Return for HMRC alone to the Bundles page and back: the form comes back at the same
// address, with its answers, and does not ask where the accounts go.

import { test, expect } from "@playwright/test";
import { serveRealSite, declineConsent, SITE_ORIGIN } from "./serveRealSite.js";

const FORM = "/companies-house/fileCompanyTaxReturn.html";
const ALONE = `${FORM}?sendTo=hmrc`;
const PROFILE = {
  companyNumber: "00000007",
  companyName: "Precision Code Ltd",
  dateOfCreation: "2019-04-01",
  accountsLastPeriodEnd: "2025-03-31",
  registeredOffice: { addressLine1: "123 High Street", cityOrTown: "Manchester", postalCode: "M1 1AA", country: "England" },
};
const RESIDENT_LTD = { bundleId: "resident-ltd", allocated: true, stripeSubscriptionId: "sub_1", tokensGranted: 100, tokensRemaining: 100 };

const bundlesUrl = (next, prefix = "") => `${SITE_ORIGIN}${prefix}/bundles.html?${new URLSearchParams({ next })}`;
const continueLink = (page) => page.locator("#continueToFormLink");
const subscribeButton = (page) => page.locator('button[data-bundle-id="resident-ltd"][data-interval="annual"]');

async function serveAccount(page, held = []) {
  const bundles = [...held];
  await serveRealSite(page, {
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles, tokensRemaining: bundles[0]?.tokensRemaining ?? 0 };
      if (url.pathname === "/api/v1/pass/my-passes") return { passes: [] };
      if (url.pathname === "/api/v1/billing/checkout") return { checkoutUrl: `${SITE_ORIGIN}/bundles.html?checkout=success` };
      if (url.pathname.startsWith("/api/v1/companies-house/company/")) return PROFILE;
      return undefined;
    },
  });
  await page.goto(`${SITE_ORIGIN}/guide.html`, { waitUntil: "domcontentloaded" });
  await declineConsent(page);
  await signIn(page);
  return bundles;
}

const signIn = (page) =>
  page.evaluate(() => {
    localStorage.setItem("cognitoIdToken", "mock-id-token");
    localStorage.setItem("userInfo", JSON.stringify({ sub: "user1", email: "person@example.com" }));
  });

const followTheLinkToBundles = async (page) => {
  await page.evaluate(() => window.EntitlementStatus.showPassNeeded("hmrc"));
  await page
    .locator("#statusMessagesContainer")
    .getByRole("link", { name: /Get a day pass|tocyn diwrnod/i })
    .click();
};

async function answerAndGoToBundles(page, address, prefix = "") {
  await page.goto(`${SITE_ORIGIN}${prefix}${address}`, { waitUntil: "load" });
  await page.locator("#companyNumber").fill("00000007");
  await page.locator("#companyLookupBtn").click();
  await expect(page.locator("#formView")).toBeVisible();
  await page.locator("#utr").fill("8596148860");
  await page.locator("#periodStart").fill("2025-04-01");
  await followTheLinkToBundles(page);
}

async function expectTheFormBack(page, address) {
  await expect(continueLink(page)).toHaveAttribute("href", address);
  await continueLink(page).click();
  await expect(page.locator("#formView")).toBeVisible();
  const back = new URL(page.url());
  expect(back.pathname + back.search).toBe(address);
  await expect(page.locator("#formCompanyNumber")).toHaveText("00000007");
  await expect(page.locator("#utr")).toHaveValue("8596148860");
  await expect(page.locator("#periodStart")).toHaveValue("2025-04-01");
}

test.describe("The way back to the Company Tax Return for HMRC alone", () => {
  for (const [language, prefix] of [
    ["English", ""],
    ["Welsh", "/cy"],
  ]) {
    test(`after a subscription, in ${language}`, async ({ page }) => {
      const bundles = await serveAccount(page);
      await answerAndGoToBundles(page, ALONE, prefix);
      await expect(page).toHaveURL(bundlesUrl(prefix + ALONE, prefix));
      await expect(subscribeButton(page)).toBeEnabled();
      bundles.push(RESIDENT_LTD);
      await subscribeButton(page).click();
      await expectTheFormBack(page, prefix + ALONE);
      await expect(page.locator("#section-sendTo")).toBeHidden();
      await expect(page.locator("#sendToHmrc")).toBeChecked();
    });
  }

  test("after a sign-in on the way", async ({ page }) => {
    const bundles = await serveAccount(page);
    await answerAndGoToBundles(page, ALONE);
    await expect(subscribeButton(page)).toBeEnabled();
    await page.evaluate(() => localStorage.removeItem("cognitoIdToken"));
    await page.reload({ waitUntil: "load" });
    await subscribeButton(page).click();
    await page.waitForURL("**/auth/login.html?next=*");
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem("postLoginRedirect"))).not.toBeNull();
    const target = await page.evaluate(() => window.postLoginRedirectTarget(sessionStorage.getItem("postLoginRedirect")));
    expect(new URL(target, SITE_ORIGIN).href).toBe(bundlesUrl(ALONE));
    await signIn(page);
    bundles.push(RESIDENT_LTD);
    await page.goto(SITE_ORIGIN + target, { waitUntil: "load" });
    await expectTheFormBack(page, ALONE);
    await expect(page.locator("#section-sendTo")).toBeHidden();
  });

  test("after the tokens are filled again", async ({ page }) => {
    const bundles = await serveAccount(page, [{ ...RESIDENT_LTD, tokensRemaining: 0 }]);
    await answerAndGoToBundles(page, ALONE);
    await expect(page.locator('#passEntryForm input[name="next"]')).toHaveValue(ALONE);
    await expect(page.locator("#continueToForm")).toBeHidden();
    bundles[0] = RESIDENT_LTD;
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expectTheFormBack(page, ALONE);
    await expect(page.locator("#section-sendTo")).toBeHidden();
  });

  for (const [language, prefix] of [
    ["English", ""],
    ["Welsh", "/cy"],
  ]) {
    test(`each link holds the answer before it is followed, so a new tab and a copy have it, in ${language}`, async ({ page, context }) => {
      await serveAccount(page, [{ ...RESIDENT_LTD, tokensRemaining: 0 }]);
      await context.route("**/bundles.html?*", (route) => route.fulfill({ contentType: "text/html", body: "<title>Bundles</title>" }));
      await page.goto(`${SITE_ORIGIN}${prefix}${ALONE}`, { waitUntil: "load" });
      await page.evaluate(() => window.EntitlementStatus.showPassNeeded("hmrc"));
      const link = page.locator("#statusMessagesContainer").getByRole("link", { name: /Get a day pass|tocyn diwrnod/i });
      const address = `${prefix}/bundles.html?${new URLSearchParams({ next: prefix + ALONE })}`;
      await expect(link).toHaveAttribute("href", address);
      const ways = { "middle button": () => link.click({ button: "middle" }), "keyboard": () => link.press("Control+Enter") };
      for (const [way, follow] of Object.entries(ways)) {
        const [tab] = await Promise.all([context.waitForEvent("page"), follow()]);
        await expect.poll(() => tab.url(), way).toBe(SITE_ORIGIN + address);
        await tab.close();
      }
      await link.press("Enter");
      await expect(page).toHaveURL(SITE_ORIGIN + address);
    });
  }

  test("carries no other part of the address", async ({ page }) => {
    await serveAccount(page);
    await page.goto(`${SITE_ORIGIN}${FORM}?companyNumber=00000007&sendTo=hmrc&periodEnd=2026-03-31`, { waitUntil: "load" });
    await followTheLinkToBundles(page);
    await expect(page).toHaveURL(bundlesUrl(ALONE));
  });
});

test("The way back to the Company Tax Return with no query has none, and the form asks where the accounts go", async ({ page }) => {
  const bundles = await serveAccount(page);
  await answerAndGoToBundles(page, FORM);
  await expect(page).toHaveURL(bundlesUrl(FORM));
  await expect(subscribeButton(page)).toBeEnabled();
  bundles.push(RESIDENT_LTD);
  await subscribeButton(page).click();
  await expectTheFormBack(page, FORM);
  await expect(page.locator("#section-sendTo")).toBeVisible();
});
