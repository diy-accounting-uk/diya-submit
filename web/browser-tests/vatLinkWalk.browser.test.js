// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/vatLinkWalk.browser.test.js
// A VAT return that starts from an assistant's link, and a long wait at HMRC's sign-in: the return goes once or not at all,
// with the figures, the period and the VAT number that the person confirmed.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const FORM = `${SITE_ORIGIN}/hmrc/vat/submitVat.html`;
const VAT_NUMBER = "123456789";
const GRANT = { hmrcGrantId: "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f", scope: "write:vat read:vat" };
const NOTHING_SENT = "Nothing was sent to HMRC. Your request waited for the HMRC sign-in, and Submit no longer holds it.";
const SUMMER = { periodStart: "2026-07-01", periodEnd: "2026-09-30", vatDueSales: 100 };
const SPRING = { periodStart: "2026-04-01", periodEnd: "2026-06-30", vatDueSales: 700 };
const LONGEST_WALK_MS = 30_000;

/** The link that an assistant gives for the figures of one quarter. */
function linkFor({ periodStart, periodEnd, vatDueSales }, sourceFileName = `records to ${periodEnd}`) {
  const handoff = {
    kind: "vat",
    route: "mcp-link",
    sourceFileName,
    packageVersion: "1.2.125",
    period: { periodStart, periodEnd },
    figures: {
      vatDueSales,
      vatDueAcquisitions: 0,
      vatReclaimedCurrPeriod: 20,
      totalValueSalesExVAT: vatDueSales * 5,
      totalValuePurchasesExVAT: 100,
      totalValueGoodsSuppliedExVAT: 0,
      totalAcquisitionsExVAT: 0,
    },
  };
  return `${FORM}?utm_source=assistant#books=${Buffer.from(JSON.stringify(handoff)).toString("base64url")}`;
}

const signInToSubmit = (page, sub) =>
  page.evaluate((id) => {
    localStorage.setItem("cognitoIdToken", `token-of-${id}`);
    localStorage.setItem("userInfo", JSON.stringify({ sub: id, email: `${id}@example.com` }));
  }, sub);

// The site for user1 with a day pass and no permission from HMRC. Answers the returns that reach HMRC.
async function serve(page) {
  const sent = [];
  await serveRealSite(page, {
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
  await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
  await signInToSubmit(page, "user1");
  return sent;
}

const expectFigures = async (page, { periodStart, periodEnd, vatDueSales }) => {
  await expect(page.locator("#vatDueSales")).toHaveValue(vatDueSales.toFixed(2), { timeout: LONGEST_WALK_MS });
  await expect(page.locator("#periodStart")).toHaveValue(periodStart);
  await expect(page.locator("#periodEnd")).toHaveValue(periodEnd);
};

async function openLink(page, quarter) {
  await page.goto(linkFor(quarter));
  await expectFigures(page, quarter);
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

async function expectFiledOnce(page, sent, { periodStart, periodEnd, vatDueSales }) {
  await expect(page.locator("#formBundleNumber")).toHaveText("123456789012", { timeout: LONGEST_WALK_MS });
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ vatNumber: VAT_NUMBER, periodStart, periodEnd, vatDueSales });
}

test.describe("A VAT return from an assistant's link", () => {
  test("goes once on the return from HMRC, with the figures of the link", async ({ page }) => {
    const sent = await serve(page);
    await openLink(page, SUMMER);
    await page.goto(callback({ code: "code-1", state: await pressSubmit(page) }));
    await expectFiledOnce(page, sent, SUMMER);
  });

  test("Back from HMRC keeps the link's figures and sends nothing", async ({ page }) => {
    const sent = await serve(page);
    await openLink(page, SUMMER);
    await pressSubmit(page);
    await page.goBack();
    await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
    await expectFigures(page, SUMMER);
    expect(sent).toEqual([]);
  });

  test("a second link opened over the first one in the same tab puts its own figures in", async ({ page }) => {
    const sent = await serve(page);
    await openLink(page, SUMMER);
    await page.goto(linkFor(SPRING));
    await expectFigures(page, SPRING);
    await expect(page).not.toHaveURL(/#books=/);
    await page.goto(callback({ code: "code-1", state: await pressSubmit(page) }));
    await expectFiledOnce(page, sent, SPRING);
  });

  test("a second link during the first one's sign-in takes the first return away", async ({ page }) => {
    const sent = await serve(page);
    await openLink(page, SUMMER);
    const state = await pressSubmit(page);
    await page.goto(linkFor(SPRING));
    await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
    await expectFigures(page, SPRING);

    // The first sign-in still finishes, and the form keeps the second link's figures.
    await page.goto(callback({ code: "code-1", state }));
    await page.waitForURL("**/submitVat.html");
    await expectFigures(page, SPRING);
    await page.waitForLoadState("networkidle");
    expect(sent).toEqual([]);
  });

  for (const [source, named] of [
    ["Harbour Lane Joinery", "Harbour Lane Joinery"],
    ["book", "your assistant's link"],
  ]) {
    test(`the last VAT number stays beside the figures of ${source}, and the page says where they came from`, async ({ page }) => {
      const sent = await serve(page);
      await openLink(page, SUMMER);
      await page.goto(linkFor(SPRING, source));
      await expectFigures(page, SPRING);
      await expect(page.locator("#vatNumber")).toHaveValue(VAT_NUMBER);
      await expect(page.locator("#vatNumberNote")).toHaveText(
        `These figures came from ${named}, which gives no VAT registration number. Check that ${VAT_NUMBER} is the number of that business.`,
      );
      await expect(page.locator("main")).toContainText(`The boxes are filled from ${named}.`);
      expect(sent).toEqual([]);
    });
  }

  for (const { when, finish } of [
    { when: "during a sign-in to HMRC", finish: false },
    { when: "after a return", finish: true },
  ]) {
    test(`another person's link ${when} has nothing of the first person's`, async ({ page }) => {
      const sent = await serve(page);
      await openLink(page, SUMMER);
      const state = await pressSubmit(page);
      if (finish) {
        await page.goto(callback({ code: "code-1", state }));
        await expectFiledOnce(page, sent, SUMMER);
      }
      const sentByFirst = sent.length;
      await page.goto(`${SITE_ORIGIN}/submit.version.txt`);
      await signInToSubmit(page, "user2");
      await page.goto(linkFor(SPRING));
      await expectFigures(page, SPRING);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("#vatNumber")).toHaveValue("");

      // The permission of the first person does not serve the second, who signs in to HMRC for their own.
      await page.fill("#vatNumber", "987654321");
      await pressSubmit(page);
      expect(sent).toHaveLength(sentByFirst);
    });
  }

  test("the same person who signs in to Submit again keeps the permission and the VAT number", async ({ page }) => {
    const sent = await serve(page);
    await openLink(page, SUMMER);
    await page.goto(callback({ code: "code-1", state: await pressSubmit(page) }));
    await expectFiledOnce(page, sent, SUMMER);
    await page.evaluate(() => localStorage.removeItem("userInfo"));
    await page.goto(FORM);
    await signInToSubmit(page, "user1");
    await page.goto(linkFor(SPRING));
    await expectFigures(page, SPRING);
    await expect(page.locator("#vatNumber")).toHaveValue(VAT_NUMBER);
    expect(await page.evaluate(() => sessionStorage.getItem("hmrcGrantId"))).toBe(GRANT.hmrcGrantId);
  });
});

test.describe("A long wait at HMRC's sign-in", () => {
  for (const [wait, minutes] of [
    ["ten minutes", 10],
    ["seventy minutes", 70],
  ]) {
    test(`a sign-in of ${wait} sends the return once`, async ({ page }) => {
      await page.clock.install();
      const sent = await serve(page);
      await openLink(page, SUMMER);
      const state = await pressSubmit(page);
      await page.clock.fastForward(minutes * 60_000);
      await page.goto(callback({ code: "code-1", state }));
      await expectFiledOnce(page, sent, SUMMER);
    });
  }

  test("Submit's session ended during the wait: nothing goes, and the figures wait in the form", async ({ page }) => {
    const sent = await serve(page);
    await openLink(page, SUMMER);
    const state = await pressSubmit(page);
    const refuse = (route) => route.fulfill({ status: 401, json: { message: "Unauthorized" } });
    await page.route("**/api/v1/hmrc/token", refuse);
    await page.goto(callback({ code: "code-1", state }));
    await page.waitForURL("**/auth/login.html**");
    await page.locator("h1").waitFor();
    await page.unroute("**/api/v1/hmrc/token", refuse);
    await signInToSubmit(page, "user1");
    // Submit's sign-in returns to the page that sent the person there, which has no code any more.
    const next = new URL(page.url()).searchParams.get("next");
    expect(next).toBe("/activities/submitVatCallback.html");
    await page.goto(SITE_ORIGIN + next);
    await page.waitForURL(FORM);
    await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
    await expectFigures(page, SUMMER);
    expect(sent).toEqual([]);
    await page.goto(callback({ code: "code-2", state: await pressSubmit(page) }));
    await expectFiledOnce(page, sent, SUMMER);
  });

  test("HMRC asks to sign in twice: the return goes once, on the second", async ({ page }) => {
    const sent = await serve(page);
    await openLink(page, SUMMER);
    const first = await pressSubmit(page);
    await page.goto(callback({ error: "access_denied", state: first }));
    await page.locator("#navigationBtn").click();
    await expect(page.locator("#statusMessagesContainer")).toContainText(NOTHING_SENT);
    const second = await pressSubmit(page);
    await page.goto(callback({ code: "code-2", state: second }));
    await expectFiledOnce(page, sent, SUMMER);
    await page.goto(callback({ code: "code-3", state: second }));
    await page.waitForLoadState("networkidle");
    expect(sent).toHaveLength(1);
  });
});
