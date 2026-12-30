// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/bundlesPaid.browser.test.js
// Back from a payment, the Bundles page says that the payment is through until the bundle is there, and then that the bundle
// has been added. Each button of a generated pass has a name of its own.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const THROUGH = "Your payment is through. Your bundle comes in a moment, and this page then shows it.";
const ADDED = "Subscription activated! Your bundle has been added.";
const RETURN = `${SITE_ORIGIN}/bundles.html?checkout=success`;
const bundle = (bundleId, tokensRemaining = 100) => ({ bundleId, allocated: true, tokensGranted: 100, tokensRemaining });

async function serve(page, account) {
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles: account.bundles, tokensRemaining: 0 };
      if (url.pathname.startsWith("/api/v1/billing/checkout/")) return { bundleId: account.sessionBundle };
      if (url.pathname === "/api/v1/billing/checkout") return { checkoutUrl: RETURN };
      return undefined;
    },
  });
}

const status = (page) => page.locator("#statusMessagesContainer .status-success");

test.describe("Back from a payment", () => {
  test("the page says that the payment is through until the bundle paid for is there", async ({ page }) => {
    const account = { bundles: [bundle("resident-vat")], sessionBundle: "resident-pro" };
    await serve(page, account);
    await page.goto(`${RETURN}&session_id=cs_1`, { waitUntil: "load" });
    await expect(status(page)).toContainText(THROUGH);

    account.bundles = [bundle("resident-vat", 99)];
    await page.waitForTimeout(4000);
    await expect(status(page)).toContainText(THROUGH);
    await expect(page.locator("#statusMessagesContainer")).not.toContainText(ADDED);

    account.bundles = [bundle("resident-pro")];
    await expect(status(page)).toContainText(ADDED, { timeout: 15_000 });
    await expect(status(page)).toHaveCount(1);
    await expect(page.locator("#currentBundles")).toContainText("Resident Pro");
  });

  test("a bundle that is there before the page is gets the present words at once", async ({ page }) => {
    await serve(page, { bundles: [bundle("resident-pro")], sessionBundle: "resident-pro" });
    await page.goto(`${RETURN}&session_id=cs_1`, { waitUntil: "load" });
    await expect(status(page)).toContainText(ADDED);
    await expect(page.locator("#statusMessagesContainer")).not.toContainText(THROUGH);
  });

  test("a change of bundle, whose return names no session, is followed by the bundle that the person chose", async ({ page }) => {
    const account = { bundles: [] };
    await serve(page, account);
    await page.goto(`${SITE_ORIGIN}/bundles.html`, { waitUntil: "load" });
    await page.locator('button[data-subscribe][data-bundle-id="resident-pro"]').first().click();
    await page.waitForURL(/bundles\.html/);
    await expect(status(page)).toContainText(THROUGH);
    account.bundles = [bundle("resident-vat")];
    await page.waitForTimeout(4000);
    await expect(status(page)).toContainText(THROUGH);
    account.bundles = [bundle("resident-pro")];
    await expect(status(page)).toContainText(ADDED, { timeout: 15_000 });
  });
});

test("a generated pass names what each of its links gives, and none says again what Show QR code does", async ({ page }) => {
  const pass = (code, passTypeId) => ({ code, passTypeId, bundleId: "week-guest", maxUses: 5, useCount: 0 });
  const passes = [pass("tiger-happy-mountain-silver", "digital-pass"), pass("maple-river-quiet-harbour", "physical-pass")];
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles: [bundle("resident-pro")], tokensRemaining: 100 };
      return url.pathname === "/api/v1/pass/my-passes" ? { passes, count: 2 } : undefined;
    },
  });
  await page.goto(`${SITE_ORIGIN}/bundles.html`, { waitUntil: "load" });
  const card = (code) => page.locator(`#generatedPassesList [data-pass-code="${code}"].bundle-row`);
  await expect(card(passes[0].code).getByRole("link", { name: "QR code to print" })).toHaveAttribute(
    "href",
    /generate-digital\.html\?code=/,
  );
  await expect(card(passes[1].code).getByRole("link", { name: "Designs to print" })).toHaveAttribute(
    "href",
    /generate-physical\.html\?code=/,
  );
  await expect(page.locator("#generatedPassesList")).not.toContainText("View QR");
});
