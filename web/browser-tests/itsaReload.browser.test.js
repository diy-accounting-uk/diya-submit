// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaReload.browser.test.js
// An Income Tax page that is reloaded while its request is on its way to HMRC: the page that comes
// back says that HMRC may have it, and does not send it again.

import path from "path";
import { test, expect } from "@playwright/test";
import { finishedSignInFor, markSignInFinished } from "./hmrcSignInReturn.js";
import { BUSINESS, HMRC_SCOPE, REQUESTS, SHOWN_IN_RECEIPTS } from "./itsaSentRequests.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

const SCREENSHOT_DIR = path.join(process.cwd(), "target/screenshots/filing-reload");
for (const { pageName, step, pendingKey, pending, shownIn = SHOWN_IN_RECEIPTS } of REQUESTS) {
  for (const moment of ["before the first answer", "during the wait"]) {
    test(`${pageName}${step ? `, the ${step}` : ""}: a reload ${moment} says that HMRC may have it and sends nothing more`, async ({
      page,
    }) => {
      await serveRealSite(page, {
        signedIn: true,
        apiHandler: (url) =>
          url.pathname === "/api/v1/bundle"
            ? { bundles: [{ bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 }] }
            : undefined,
      });
      let writes = 0;
      let arrive;
      const arrived = new Promise((resolve) => (arrive = resolve));
      await page.route(
        (url) => url.pathname.startsWith("/api/v1/hmrc/itsa/"),
        async (route) => {
          if (route.request().method() === "GET") return route.fallback();
          if (route.request().headers()["x-initial-request"] === "true") writes += 1;
          if (moment === "during the wait") {
            await route.fulfill({ status: 202, headers: { "x-request-id": "request-1" }, contentType: "application/json", body: "{}" });
          }
          return arrive();
        },
      );
      await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
      await page.evaluate(
        ([key, request, scope]) => {
          localStorage.setItem("consent.analytics", "declined");
          sessionStorage.setItem("hmrcGrantId", "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f");
          sessionStorage.setItem("hmrcTokenScope", scope);
          sessionStorage.setItem(key, JSON.stringify(request));
        },
        [pendingKey, { testScenario: "", runFraudPreventionHeaderValidation: false, ...pending }, HMRC_SCOPE],
      );
      await page.evaluate(markSignInFinished, finishedSignInFor(pendingKey));
      await page.goto(`${SITE_ORIGIN}/hmrc/itsa/${pageName}.html`, { waitUntil: "load" });
      await arrived;
      if (moment === "during the wait") {
        await expect(page.locator("#statusMessagesContainer")).toContainText("Waiting for HMRC's answer...");
      }
      await page.reload({ waitUntil: "networkidle" });

      const status = page.locator("#statusMessagesContainer");
      await expect(status).toContainText("Submit does not know yet whether HMRC has this.");
      await expect(status).toContainText(shownIn);
      await expect(page.locator("main")).not.toContainText(/HMRC has not got|Failed to file/);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${pageName}-${step ?? "send"}-${moment.replaceAll(" ", "-")}.png`) });
      expect(writes).toBe(1);

      // The note is read once: the page opened again says nothing of it.
      await page.reload({ waitUntil: "networkidle" });
      await expect(status).not.toContainText("Submit does not know yet");
    });
  }
}

// The page asks two services for the person's IP address before it sends, and waits up to 3 seconds for each.
// The amended UK property update first reads what HMRC holds, for which it needs the address, and keeps its request until then.
const READS_HMRC_FIRST = "ukPropertyPeriodAmend";

for (const { pageName, step, pendingKey, pending } of REQUESTS.filter((request) => request.pageName !== READS_HMRC_FIRST)) {
  test(`${pageName}${step ? ` (${step})` : ""}: a reload before the request goes says that its outcome is not known`, async ({ page }) => {
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) =>
        url.pathname === "/api/v1/bundle"
          ? { bundles: [{ bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 }] }
          : undefined,
    });
    await page.addInitScript(() => (window.RTCPeerConnection = undefined));
    let lookUp;
    const lookedUp = new Promise((resolve) => (lookUp = resolve));
    // With no answer, the page is still waiting for the address when it is reloaded.
    await page.route("https://api.ipify.org/**", () => lookUp());
    await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
    await page.evaluate(
      ([key, request, scope]) => {
        localStorage.setItem("consent.analytics", "declined");
        sessionStorage.setItem("hmrcGrantId", "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f");
        sessionStorage.setItem("hmrcTokenScope", scope);
        sessionStorage.setItem(key, JSON.stringify(request));
      },
      [pendingKey, { testScenario: "", runFraudPreventionHeaderValidation: false, ...pending }, HMRC_SCOPE],
    );
    await page.evaluate(markSignInFinished, finishedSignInFor(pendingKey));
    await page.goto(`${SITE_ORIGIN}/hmrc/itsa/${pageName}.html`, { waitUntil: "load" });
    await lookedUp;
    await page.reload({ waitUntil: "load" });
    await expect(page.locator("#statusMessagesContainer")).toContainText("Submit does not know yet whether HMRC has this.");
  });
}

// These pages send without a read of the person's pass first.
const READS_NO_PASS = ["cisDeductions", "income", "taxCalculation"];

for (const { pageName, step, pendingKey, pending } of REQUESTS.filter((request) => !READS_NO_PASS.includes(request.pageName))) {
  test(`${pageName}${step ? ` (${step})` : ""}: a reload while the page reads the pass takes the request away, and nothing is sent`, async ({
    page,
  }) => {
    await serveRealSite(page, { signedIn: true });
    // Two widgets of the header read the bundles as well, before the page's own check does.
    const readsOfHeader = 2;
    let isPassAnswered = false;
    let unansweredReads = 0;
    await page.route("**/api/v1/bundle", (route) => {
      if (!isPassAnswered) return (unansweredReads += 1);
      return route.fulfill({ json: { bundles: [{ bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 }] } });
    });
    let writes = 0;
    await page.route(
      (url) => url.pathname.startsWith("/api/v1/hmrc/itsa/"),
      (route) => {
        if (route.request().method() === "GET") return route.fallback();
        writes += 1;
      },
    );
    await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
    await page.evaluate(
      ([key, request, scope]) => {
        localStorage.setItem("consent.analytics", "declined");
        sessionStorage.setItem("hmrcGrantId", "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f");
        sessionStorage.setItem("hmrcTokenScope", scope);
        sessionStorage.setItem(key, JSON.stringify(request));
      },
      [pendingKey, { testScenario: "", runFraudPreventionHeaderValidation: false, ...pending }, HMRC_SCOPE],
    );
    await page.evaluate(markSignInFinished, finishedSignInFor(pendingKey));
    await page.goto(`${SITE_ORIGIN}/hmrc/itsa/${pageName}.html`, { waitUntil: "load" });
    await expect.poll(() => unansweredReads).toBeGreaterThan(readsOfHeader);
    expect(writes).toBe(0);
    // An answer to the page that is left would let it send, so the answers start with the page that comes back.
    page.once("framenavigated", () => (isPassAnswered = true));
    await page.reload({ waitUntil: "load" });
    await expect(page.locator("#statusMessagesContainer")).toContainText("Nothing was sent to HMRC.");
    expect(await page.evaluate((key) => sessionStorage.getItem(key), pendingKey)).toBeNull();
    await page.waitForLoadState("networkidle");
    expect(writes).toBe(0);
  });
}

for (const { pageName, loadKey, saveKey, form } of [
  { pageName: "lossesAndClaims", loadKey: "pendingLossesLoadRequest", saveKey: "pendingLossesSaveRequest", form: "#lossesEditForm" },
  {
    pageName: "taxLiabilityAdjustments",
    loadKey: "pendingAdjustmentsLoadRequest",
    saveKey: "pendingAdjustmentsSaveRequest",
    form: "#adjustmentsEditForm",
  },
]) {
  test(`${pageName}: the tick that suspends HMRC's checks comes back with the load, and a reload sends nothing`, async ({ page }) => {
    await serveRealSite(page, {
      signedIn: true,
      apiHandler: (url) => {
        if (url.pathname === "/api/v1/bundle")
          return { bundles: [{ bundleId: "resident-pro", allocated: true, tokensGranted: 3, tokensRemaining: 3 }] };
        return url.pathname.startsWith("/api/v1/hmrc/itsa/") ? {} : undefined;
      },
    });
    const writes = [];
    page.on("request", (request) => {
      if (request.method() !== "GET" && new URL(request.url()).pathname.startsWith("/api/v1/hmrc/itsa/")) writes.push(request.url());
    });
    await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
    await page.evaluate(
      ([key, business, scope]) => {
        localStorage.setItem("consent.analytics", "declined");
        sessionStorage.setItem("hmrcGrantId", "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f");
        sessionStorage.setItem("hmrcTokenScope", scope);
        const load = { ...business, typeOfBusiness: "self-employment", testScenario: "", runFraudPreventionHeaderValidation: false };
        sessionStorage.setItem(key, JSON.stringify({ ...load, suspendTemporalValidations: true }));
      },
      [loadKey, BUSINESS, HMRC_SCOPE],
    );
    await page.evaluate(markSignInFinished, finishedSignInFor(loadKey));
    await page.goto(`${SITE_ORIGIN}/hmrc/itsa/${pageName}.html`, { waitUntil: "networkidle" });
    await expect(page.locator(form)).toBeVisible();
    await expect(page.locator("#suspendTemporalValidations")).toBeChecked();
    expect(await page.evaluate((key) => sessionStorage.getItem(key), saveKey)).toBeNull();
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#loadCriteriaForm")).toBeVisible();
    expect(writes).toEqual([]);
  });
}
