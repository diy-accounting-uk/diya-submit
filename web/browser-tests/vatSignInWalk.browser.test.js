// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/vatSignInWalk.browser.test.js
// A VAT return from the press of Submit through HMRC's sign-in and back: it goes once or not at all, and the page says which.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { openVatFormFromFixtureBook, refillVatFormFromFixtureBook } from "../../behaviour-tests/helpers/vat-fixture-book.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const FORM = `${SITE_ORIGIN}/hmrc/vat/submitVat.html`;
const VAT_NUMBER = "123456789";
const GRANT = { hmrcGrantId: "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f", scope: "write:vat read:vat" };
const NOTHING_SENT = "Nothing was sent to HMRC. Your request waited for the HMRC sign-in, and Submit no longer holds it.";
const RECORDS = {
  periodStart: "2026-07-01",
  periodEnd: "2026-09-30",
  boxes: { vatDueSales: 100, vatReclaimedCurrPeriod: 20, totalValueSalesExVAT: 500, totalValuePurchasesExVAT: 100 },
};

// The site signed in with a day pass. Answers the returns that reach HMRC.
async function serve(page, returnAnswer = null) {
  const sent = [];
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url, request) => {
      if (url.pathname === "/api/v1/bundle") {
        return { bundles: [{ bundleId: "day-guest", allocated: true, tokensGranted: 3, tokensRemaining: 3 }] };
      }
      if (url.pathname === "/api/v1/hmrc/token") return GRANT;
      if (url.pathname !== "/api/v1/hmrc/vat/return") return undefined;
      sent.push(request.postDataJSON());
      return { formBundleNumber: "123456789012", processingDate: "2026-11-27T12:00:01.000Z" };
    },
  });
  await page.addInitScript(() => localStorage.setItem("consent.analytics", "declined"));
  if (returnAnswer) {
    await page.route("**/api/v1/hmrc/vat/return", (route) => {
      sent.push(route.request().postDataJSON());
      return route.fulfill(returnAnswer);
    });
  }
  return sent;
}

async function openFilledForm(page) {
  await page.goto(FORM);
  await openVatFormFromFixtureBook(page, RECORDS);
  await page.fill("#vatNumber", VAT_NUMBER);
}

// Presses Submit with no permission, and answers the state of the sign-in at HMRC that it opens.
async function pressSubmit(page) {
  await page.check("#declaration");
  await page.locator("#submitBtn").click();
  await page.waitForURL(/oauth\/authorize/);
  return new URL(page.url()).searchParams.get("state");
}

const callback = (query) => `${SITE_ORIGIN}/activities/submitVatCallback.html?${new URLSearchParams(query)}`;

const expectFiled = (page) => expect(page.locator("#formBundleNumber")).toHaveText("123456789012", { timeout: 30_000 });

test.describe("A VAT return and HMRC's sign-in", () => {
  test("Back after the return is filed does not open the page that says the connection failed", async ({ page }) => {
    const sent = await serve(page);
    await openFilledForm(page);
    const state = await pressSubmit(page);
    await page.goto(callback({ code: "code-1", state }));
    await expectFiled(page);
    await page.goBack();
    expect(new URL(page.url()).pathname).not.toContain("submitVatCallback");
    expect(sent).toHaveLength(1);
  });

  test("a return whose page is slow to start still goes, because the person came straight back", async ({ page }) => {
    await page.clock.install();
    const sent = await serve(page);
    await openFilledForm(page);
    const state = await pressSubmit(page);
    let answerBundles;
    const bundlesWait = new Promise((resolve) => (answerBundles = resolve));
    await page.route("**/api/v1/bundle", async (route) => {
      await bundlesWait;
      await route.fallback();
    });
    await page.goto(callback({ code: "code-1", state }));
    await page.waitForURL("**/submitVat.html");
    await page.waitForFunction(() => Boolean(window.handleFormSubmission));
    await page.clock.fastForward(150_000);
    answerBundles();
    await page.clock.resume();
    await expectFiled(page);
    expect(sent).toHaveLength(1);
  });

  test("Back from HMRC keeps the figures of a form that an obligation's link opened", async ({ page }) => {
    const sent = await serve(page);
    await page.goto(`${FORM}?vrn=${VAT_NUMBER}&periodStart=${RECORDS.periodStart}&periodEnd=${RECORDS.periodEnd}`);
    await refillVatFormFromFixtureBook(page, RECORDS);
    await pressSubmit(page);
    await page.goBack();
    await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
    await expect(page.locator("#vatDueSales")).toHaveValue("100.00");
    await expect(page.locator("#periodEnd")).toHaveValue(RECORDS.periodEnd);
    expect(sent).toEqual([]);

    const state = await pressSubmit(page);
    await page.goto(callback({ code: "code-1", state }));
    await expectFiled(page);
    expect(sent).toHaveLength(1);
  });

  test("another client's link for the same quarter does not fill with the first client's figures", async ({ page }) => {
    const sent = await serve(page);
    const linkFor = (vrn) => `${FORM}?${new URLSearchParams({ vrn, periodStart: RECORDS.periodStart, periodEnd: RECORDS.periodEnd })}`;
    await page.goto(linkFor(VAT_NUMBER));
    await refillVatFormFromFixtureBook(page, RECORDS);
    await pressSubmit(page);

    await page.goto(linkFor("987654321"));
    await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
    await expect(page.locator("#vatNumber")).toHaveValue("987654321");
    await expect(page.locator("#vatDueSales")).toHaveValue("");
    expect(await page.evaluate(() => window.booksImport.vatFillSource().route)).toBe("typed");
    await expect(page.locator("#vatLoadedLine")).toContainText("They are empty now, because you opened a link for other figures.");

    // Nor do they come back when the period changes and is the first one again.
    await page.fill("#periodEnd", "2026-10-31");
    await page.fill("#periodEnd", RECORDS.periodEnd);
    await expect(page.locator("#vatDueSales")).toHaveValue("");
    expect(sent).toEqual([]);
  });

  test("another client's link for another quarter keeps none of the first client's figures to put back", async ({ page }) => {
    await serve(page);
    await page.goto(`${FORM}?vrn=${VAT_NUMBER}&periodStart=${RECORDS.periodStart}&periodEnd=${RECORDS.periodEnd}`);
    await refillVatFormFromFixtureBook(page, RECORDS);
    await pressSubmit(page);
    await page.goto(`${FORM}?vrn=987654321&periodStart=2026-10-01&periodEnd=2026-12-31`);
    await expect(page.locator("#vatLoadedLine")).toContainText("because you opened a link for other figures.");
    await page.fill("#periodStart", RECORDS.periodStart);
    await page.fill("#periodEnd", RECORDS.periodEnd);
    await expect(page.locator("#vatDueSales")).toHaveValue("");
  });

  test("a browser that can store nothing more still sends the return, and the page shows its receipt", async ({ page }) => {
    const sent = await serve(page);
    await openFilledForm(page);
    await page.evaluate((grant) => {
      sessionStorage.setItem("hmrcGrantId", grant.hmrcGrantId);
      sessionStorage.setItem("hmrcTokenScope", grant.scope);
      const store = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === sessionStorage) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        return store.call(this, key, value);
      };
    }, GRANT);
    await page.check("#declaration");
    await page.locator("#submitBtn").click();
    await expectFiled(page);
    await expect(page.locator("#failureDetail")).toHaveCount(0);
    expect(sent).toHaveLength(1);
  });

  test("the first page, brought back from the browser's memory after its return went, opens again", async ({ page }) => {
    await serve(page);
    await openFilledForm(page);
    await page.evaluate(() => {
      window.keptFromBefore = true;
      window.hmrcScopeCheck.holdForSignIn("submission_data", {}, "state-1");
      // The page that came back from the sign-in has sent the request.
      sessionStorage.removeItem("submission_data");
      sessionStorage.removeItem("hmrcRequestWaiting");
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await expect.poll(() => page.evaluate(() => window.keptFromBefore ?? false).catch(() => true)).toBe(false);
  });

  test("a return refused because Submit's own session ended is not said to be on its way", async ({ page }) => {
    const sent = await serve(page, { status: 401, json: { message: "Unauthorized" } });
    await openFilledForm(page);
    const state = await pressSubmit(page);
    await page.goto(callback({ code: "code-1", state }));
    await page.waitForURL("**/auth/login.html**", { timeout: 30_000 });
    expect(sent).toHaveLength(1);
    await page.goto(FORM);
    await expect(page.locator("#vatDueSales")).toHaveValue("100.00");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main")).not.toContainText("Submit does not know yet");
  });

  test("a return whose answer is lost on the way is still said to be not known", async ({ page }) => {
    await serve(page);
    const sent = [];
    await page.route("**/api/v1/hmrc/vat/return", (route) => sent.push(route.request().method()));
    await openFilledForm(page);
    const state = await pressSubmit(page);
    await page.goto(callback({ code: "code-1", state }));
    await expect.poll(() => sent.length, { timeout: 30_000 }).toBe(1);
    await page.reload();
    await expect(page.locator("#statusMessagesContainer")).toContainText("Submit does not know yet whether HMRC has this.");
  });

  for (const { person, sub, box } of [
    { person: "the same person", sub: "user1", box: "100.00" },
    { person: "another person", sub: "user2", box: "" },
  ]) {
    test(`after Submit's own sign-in opens, ${person} sends nothing without a press`, async ({ page }) => {
      const sent = await serve(page);
      await openFilledForm(page);
      const state = await pressSubmit(page);
      // The callback has finished HMRC's sign-in when Submit's own session ends.
      await page.route("**/hmrc/vat/submitVat.html", (route) =>
        route.fulfill({ status: 200, contentType: "text/html", body: '<script>location.replace("/auth/login.html")</script>' }),
      );
      await page.goto(callback({ code: "code-1", state }));
      await page.waitForURL("**/auth/login.html");
      await page.locator("h1").waitFor();
      await page.unroute("**/hmrc/vat/submitVat.html");
      await page.addInitScript((id) => localStorage.setItem("userInfo", JSON.stringify({ sub: id })), sub);
      await page.goto(FORM);
      await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
      await expect(page.locator("#vatDueSales")).toHaveValue(box);
      await page.waitForLoadState("networkidle");
      expect(sent).toEqual([]);
    });
  }

  test("a request does not go for another person who signed in to Submit in another tab", async ({ page }) => {
    const sent = await serve(page);
    await openFilledForm(page);
    const state = await pressSubmit(page);
    await page.addInitScript(() => localStorage.setItem("userInfo", JSON.stringify({ sub: "user2" })));
    await page.goto(callback({ code: "code-1", state }));
    await page.waitForURL("**/submitVat.html");
    await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
    await expect(page.locator("#vatDueSales")).toHaveValue("");
    expect(sent).toEqual([]);
  });

  // Safari on an iPhone sends no beforeunload.
  const sendNoBeforeunload = (page) =>
    page.addInitScript(() => {
      const listen = window.addEventListener.bind(window);
      window.addEventListener = (type, ...rest) => (type === "beforeunload" ? undefined : listen(type, ...rest));
    });

  test("a reload during the send says that HMRC may have the return, in a browser that sends no beforeunload", async ({ page }) => {
    await sendNoBeforeunload(page);
    await serve(page);
    const sent = [];
    await page.route("**/api/v1/hmrc/vat/return", (route) => sent.push(route.request().method()));
    await openFilledForm(page);
    const state = await pressSubmit(page);
    await page.goto(callback({ code: "code-1", state }));
    await expect.poll(() => sent.length, { timeout: 30_000 }).toBe(1);
    await page.reload();
    await expect(page.locator("#statusMessagesContainer")).toContainText("Submit does not know yet whether HMRC has this.");
    expect(sent).toHaveLength(1);
  });

  test("a return that starts when the page is already on its way to Submit's sign-in is not said to be on its way", async ({ page }) => {
    const sent = await serve(page);
    // Submit's sign-in is slow to open, so the page is still there when the return would go.
    await page.route("**/auth/login.html**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await route.fallback();
    });
    await openFilledForm(page);
    const state = await pressSubmit(page);
    // Another request of the page finds that Submit's session has ended.
    await page.route("**/api/v1/hmrc/vat/payment", (route) => route.fulfill({ status: 401, json: { message: "Unauthorized" } }));
    await page.addInitScript(() => {
      if (!window.location.pathname.endsWith("/submitVat.html")) return;
      document.addEventListener("DOMContentLoaded", () => {
        const noteAndSend = window.noteUntilAnswered;
        window.noteUntilAnswered = (noReceipt, send) =>
          noteAndSend(noReceipt, async () => {
            await window.authorizedFetch("/api/v1/hmrc/vat/payment");
            return send();
          });
      });
    });
    await page.goto(callback({ code: "code-1", state }));
    await page.waitForURL("**/auth/login.html**", { timeout: 30_000 });
    expect(sent).toEqual([]);
    expect(await page.evaluate(() => sessionStorage.getItem("hmrcWriteOnItsWay"))).toBeNull();
    await page.goto(FORM);
    await expect(page.locator("#vatDueSales")).toHaveValue("100.00");
    await page.waitForLoadState("networkidle");
    await expect(page.locator("main")).not.toContainText("Submit does not know yet");
  });
});
