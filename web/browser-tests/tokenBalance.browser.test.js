// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/tokenBalance.browser.test.js
// One token balance everywhere: the header follows a bundle request and a generated pass, the
// generated pass lands in My generated passes in focus, and a reader with no
// token bundle sees no balance.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { serveRealSite, SITE_ORIGIN, screenshotAll } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const totalOf = (bundles) => bundles.reduce((sum, b) => sum + Math.max(0, b.tokensGranted - (b.tokensConsumed || 0)), 0);

test.describe("token balance", () => {
  test("the header shows the new balance after Request Day pass", async ({ page }) => {
    let bundles = [];
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url, request) => {
        if (url.pathname === "/api/v1/bundle" && request.method() === "POST") {
          bundles = [{ bundleId: "day-guest", allocated: true, tokensGranted: 3, tokensConsumed: 0 }];
          return { status: "granted" };
        }
        if (url.pathname === "/api/v1/bundle") return { bundles, tokensRemaining: totalOf(bundles) };
        if (url.pathname === "/api/v1/pass/my-passes") return { passes: [] };
        return undefined;
      },
    });
    await page.goto(`${SITE_ORIGIN}/bundles.html`, { waitUntil: "domcontentloaded" });

    await expect(page.locator(".token-balance")).toBeHidden();
    await page.getByRole("button", { name: /^Request Day pass/ }).click();
    await expect(page.locator(".token-balance .token-count")).toHaveText("3 tokens");
    await screenshotAll(page, "balance", "bundles-after-request");
  });

  test("the header agrees with the balance after a pass, on the landing in My generated passes", async ({ page }) => {
    const bundles = [
      { bundleId: "resident-pro", allocated: true, tokensGranted: 100, tokensConsumed: 10, tokensRemaining: 90 },
      { bundleId: "day-guest", allocated: true, tokensGranted: 3, tokensConsumed: 0, tokensRemaining: 3 },
    ];
    let generated = false;
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) => {
        if (url.pathname === "/api/v1/pass/generate") {
          generated = true;
          return { code: "tiger-happy-mountain-silver", passTypeId: "digital-pass", maxUses: 20, tokensConsumed: 10, tokensRemaining: 83 };
        }
        if (url.pathname === "/api/v1/pass/my-passes") {
          return { passes: [{ code: "tiger-happy-mountain-silver", passTypeId: "digital-pass", maxUses: 20, useCount: 0 }] };
        }
        if (url.pathname === "/api/v1/bundle") {
          const resident = { ...bundles[0], tokensConsumed: generated ? 20 : 10, tokensRemaining: generated ? 80 : 90 };
          const list = [resident, bundles[1]];
          return { bundles: list, tokensRemaining: totalOf(list) };
        }
        return undefined;
      },
    });
    await page.goto(`${SITE_ORIGIN}/passes/generate-digital.html`, { waitUntil: "domcontentloaded" });

    await expect(page.locator(".token-balance .token-count")).toHaveText("93 tokens");
    await expect(page.locator("#tokenInfo")).toBeVisible();
    await page.locator("#generatePassBtn").click();

    await page.waitForURL(/\/bundles\.html\?newPass=tiger-happy-mountain-silver#myGeneratedPasses/);
    await expect(page.locator(".token-balance .token-count")).toHaveText("83 tokens");
    await expect(page.locator("#myGeneratedPasses")).toBeVisible();
    await expect(page.locator('[data-pass-code="tiger-happy-mountain-silver"]')).toBeFocused();
    await expect(page.locator("#statusMessagesContainer")).toContainText("Track what this link earns under My generated passes");
    await screenshotAll(page, "balance", "generate-digital-after");
  });

  for (const kind of ["digital", "physical"]) {
    const openGeneratePage = async (page, bundles) => {
      await serveRealSite(page, {
        signedIn: true,
        apiHandler: (url) => (url.pathname === "/api/v1/bundle" ? { bundles, tokensRemaining: 0 } : undefined),
      });
      const bundlesRead = page.waitForResponse((response) => response.url().endsWith("/api/v1/bundle"));
      await page.goto(`${SITE_ORIGIN}/passes/generate-${kind}.html`, { waitUntil: "domcontentloaded" });
      await bundlesRead;
    };

    test(`the holder of an unlimited bundle can make a ${kind} pass and reads no count of tokens`, async ({ page }) => {
      await openGeneratePage(page, [{ bundleId: "resident-tax-agent", allocated: true, tokensGranted: "unlimited", tokensConsumed: 0 }]);

      await expect(page.locator(".token-balance .token-count")).toHaveText("Unlimited tokens");
      await expect(page.locator("#generatePassBtn")).toBeEnabled();
      await expect(page.locator("#tokenInfo")).toBeHidden();
      await screenshotAll(page, "balance", `generate-${kind}-unlimited`);
    });

    for (const [name, bundle] of [
      ["does not open the page", { bundleId: "week-guest" }],
      ["has ended", { bundleId: "resident-tax-agent", expiry: "2020-01-01T00:00:00.000Z" }],
    ]) {
      test(`an unlimited bundle that ${name} makes no ${kind} pass`, async ({ page }) => {
        await openGeneratePage(page, [{ allocated: true, tokensGranted: "unlimited", tokensConsumed: 0, ...bundle }]);

        await expect(page.locator("#tokenInfo")).toBeVisible();
        await expect(page.locator("#generatePassBtn")).toBeDisabled();
      });
    }
  }

  test("the bundles page shows no refresh date for tokens that a pass gave once", async ({ page }) => {
    const bundles = [
      { bundleId: "resident-vat-comp", allocated: true, tokensGranted: 20, tokensConsumed: 5, tokensRemaining: 15, tokenResetAt: null },
    ];
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) => {
        if (url.pathname === "/api/v1/bundle") return { bundles, tokensRemaining: 15 };
        if (url.pathname === "/api/v1/pass/my-passes") return { passes: [] };
        return undefined;
      },
    });
    await page.goto(`${SITE_ORIGIN}/bundles.html`, { waitUntil: "domcontentloaded" });

    const held = page.locator(".service-item, .bundle-row").filter({ hasText: "20 tokens allocated" }).first();
    await expect(held).toContainText("15 remaining");
    await expect(held).not.toContainText("refreshes");
  });

  test("the header shows the new balance after a payment, when the bundle comes after the page has loaded", async ({ page }) => {
    let bundles = [];
    let reads = 0;
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) => {
        if (url.pathname !== "/api/v1/bundle") return undefined;
        reads += 1;
        return { bundles, tokensRemaining: totalOf(bundles) };
      },
    });
    await page.goto(`${SITE_ORIGIN}/bundles.html?checkout=success`, { waitUntil: "load" });
    await expect.poll(() => reads).toBeGreaterThan(0);
    await expect(page.locator(".token-balance")).toBeHidden();
    bundles = [{ bundleId: "resident-pro", allocated: true, tokensGranted: 100, tokensConsumed: 0, tokensRemaining: 100 }];
    await expect(page.locator(".token-balance .token-count")).toHaveText("100 tokens", { timeout: 10_000 });
  });

  const PAID_BUNDLE = { bundleId: "resident-pro", allocated: true, tokensGranted: 100, tokensConsumed: 0, tokensRemaining: 100 };

  // Bundles after a checkout, on a clock that the test moves. The answer to each read is the list as it is then.
  async function openAfterPayment(page) {
    const account = { bundles: [], reads: 0 };
    await page.clock.install();
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) => {
        if (url.pathname !== "/api/v1/bundle") return undefined;
        account.reads += 1;
        return { bundles: account.bundles, tokensRemaining: totalOf(account.bundles) };
      },
    });
    await page.goto(`${SITE_ORIGIN}/bundles.html?checkout=success`, { waitUntil: "load" });
    await expect.poll(() => account.reads).toBeGreaterThan(0);
    await page.waitForLoadState("networkidle");
    return account;
  }

  async function passTime(page, seconds) {
    for (let passed = 0; passed < seconds; passed += 3) {
      await page.clock.runFor(3000);
      await page.waitForTimeout(20);
    }
  }

  test("the header shows the new balance when the bundle comes long after the payment, and the page stops looking", async ({ page }) => {
    const account = await openAfterPayment(page);
    await passTime(page, 60);
    await expect(page.locator(".token-balance")).toBeHidden();
    account.bundles = [PAID_BUNDLE];
    await passTime(page, 60);
    await expect(page.locator(".token-balance .token-count")).toHaveText("100 tokens");
    await expect(page.locator("#currentBundles")).toContainText("Resident Pro");
    const readsAtRest = account.reads;
    await passTime(page, 300);
    expect(account.reads).toBe(readsAtRest);
  });

  test("the page stops looking for a paid bundle that does not come", async ({ page }) => {
    const account = await openAfterPayment(page);
    const readsAtFirst = account.reads;
    await passTime(page, 190);
    const readsAtRest = account.reads;
    expect(readsAtRest).toBeGreaterThan(readsAtFirst);
    await passTime(page, 600);
    expect(account.reads).toBe(readsAtRest);
  });

  test("one change of the bundles reads the balance once", async ({ page }) => {
    let reads = 0;
    let bundles = [{ ...PAID_BUNDLE, tokensConsumed: 1, tokensRemaining: 99 }];
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) => {
        if (url.pathname !== "/api/v1/bundle") return undefined;
        reads += 1;
        return { bundles, tokensRemaining: totalOf(bundles) };
      },
    });
    // This script reads the bundles for the account's HMRC side, which is not the balance.
    await page.route("**/developer-mode.js", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
    await page.goto(`${SITE_ORIGIN}/tools.html`, { waitUntil: "load" });
    const count = page.locator(".token-balance .token-count");
    await expect(count).toHaveText("99 tokens");
    await page.waitForLoadState("networkidle");
    reads = 0;
    bundles = [{ ...PAID_BUNDLE, tokensConsumed: 2, tokensRemaining: 98 }];
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("bundle-changed")));
    await expect(count).toHaveText("98 tokens");
    await page.waitForLoadState("networkidle");
    expect(reads).toBe(1);
  });

  test("the header's activity line follows a bundle that comes after the page has loaded", async ({ page }) => {
    let bundles = [];
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) => (url.pathname === "/api/v1/bundle" ? { bundles, tokensRemaining: totalOf(bundles) } : undefined),
    });
    await page.goto(`${SITE_ORIGIN}/hmrc/vat/submitVat.html`, { waitUntil: "load" });
    const activity = page.locator(".entitlement-status");
    await expect(activity).toHaveClass(/status-requires/);
    bundles = [{ bundleId: "day-guest", allocated: true, tokensGranted: 3, tokensConsumed: 0, tokensRemaining: 3 }];
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("bundle-changed")));
    await expect(activity).toHaveClass(/status-granted/);
  });

  test("a reader with no token bundle sees no balance", async ({ page }) => {
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) =>
        url.pathname === "/api/v1/bundle" ? { bundles: [{ bundleId: "operator", allocated: true }], tokensRemaining: 0 } : undefined,
    });
    await page.goto(`${SITE_ORIGIN}/bundles.html`, { waitUntil: "domcontentloaded" });

    await expect(page.locator(".login-status")).toHaveAttribute("aria-label", /^Signed in as /);
    await expect(page.locator(".token-balance")).toBeHidden();
  });
});
