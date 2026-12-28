// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/commissionEarnings.browser.test.js
// My generated passes shows the referrer's own held, payable and paid commission, credit apart from
// cash, with the day each held part releases. A form with no money is left out.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { serveRealSite, SITE_ORIGIN, screenshotAll } from "./serveRealSite.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const pass = { code: "tiger-happy-mountain-silver", passTypeId: "digital-pass", maxUses: 50, useCount: 2 };

const nothing = { held: { totalPence: 0, releases: [] }, payable: { totalPence: 0 }, paid: { totalPence: 0 } };
const credit = {
  held: { totalPence: 25, releases: [{ releaseDate: "2026-12-09", amountPence: 25 }] },
  payable: { totalPence: 0 },
  paid: { totalPence: 75 },
};
const cash = {
  held: {
    totalPence: 400,
    releases: [
      { releaseDate: "2026-12-01", amountPence: 300 },
      { releaseDate: "2026-12-05", amountPence: 100 },
    ],
  },
  payable: { totalPence: 250 },
  paid: { totalPence: 1099 },
};

async function openPasses(page, earnings, path = "bundles.html") {
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/pass/my-passes") return { passes: [pass], count: 1 };
      if (url.pathname === "/api/v1/bundle") return { bundles: [], tokensRemaining: 0 };
      if (url.pathname === "/api/v1/commission/mine") return { currency: "gbp", ...earnings };
      return undefined;
    },
  });
  const answered = page.waitForResponse((response) => response.url().endsWith("/api/v1/commission/mine"));
  await page.goto(`${SITE_ORIGIN}/${path}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#myGeneratedPasses")).toBeVisible();
  await answered;
}

const CREDIT_ROWS = ["Held: £0.25", "£0.25 releases on 9 December 2026", "Payable: £0.00", "Paid: £0.75"];
const CASH_ROWS = ["Held: £4.00", "£3.00 releases on 1 December 2026; £1.00 releases on 5 December 2026", "Payable: £2.50", "Paid: £10.99"];

test.describe("commission earnings", () => {
  const rowsOf = (page, form) => page.locator(`#commissionEarnings [data-earnings-form="${form}"] [data-earnings]`);
  const headings = (page) => page.locator("#commissionEarnings [data-earnings-form] > strong");

  const notes = (page) => page.locator("#commissionEarnings [data-earnings-form] > p");

  test("credit and cash each have their own held, payable and paid", async ({ page }) => {
    await openPasses(page, { credit, cash });
    await expect(page.locator("#commissionEarnings")).toBeVisible();
    await expect(headings(page)).toHaveText(["Credit on your subscription", "Cash"]);
    await expect(rowsOf(page, "credit")).toHaveText(CREDIT_ROWS);
    await expect(rowsOf(page, "cash")).toHaveText(CASH_ROWS);
    await expect(notes(page)).toHaveText(["Cash payments are not open yet."]);
    await screenshotAll(page, "commission-earnings", "bundles-earnings");
  });

  test("credit alone shows no cash", async ({ page }) => {
    await openPasses(page, { credit, cash: nothing });
    await expect(headings(page)).toHaveText(["Credit on your subscription"]);
    await expect(notes(page)).toHaveCount(0);
    await expect(rowsOf(page, "credit")).toHaveText(CREDIT_ROWS);
  });

  test("cash alone shows no credit", async ({ page }) => {
    await openPasses(page, { credit: nothing, cash });
    await expect(headings(page)).toHaveText(["Cash"]);
    await expect(rowsOf(page, "cash")).toHaveText(CASH_ROWS);
    await expect(notes(page)).toHaveText(["Cash payments are not open yet."]);
  });

  test("a paid sum that a reversal takes back in full still shows", async ({ page }) => {
    await openPasses(page, { credit: nothing, cash: { ...nothing, payable: { totalPence: -500 }, paid: { totalPence: 500 } } });
    await expect(rowsOf(page, "cash")).toHaveText(["Held: £0.00", "Payable: -£5.00", "Paid: £5.00"]);
  });

  test("shows nothing when nothing has been earned", async ({ page }) => {
    await openPasses(page, { credit: nothing, cash: nothing });
    await expect(page.locator("#commissionEarnings")).toBeHidden();
  });

  test("reads in Welsh on the Welsh page", async ({ page }) => {
    await openPasses(page, { credit, cash }, "cy/bundles.html");
    await expect(headings(page)).toHaveText(["Credyd ariannol ar eich tanysgrifiad", "Arian parod"]);
    await expect(notes(page)).toHaveText(["Nid yw taliadau arian parod ar agor eto."]);
    await expect(rowsOf(page, "cash").first()).toHaveText("Wedi’i ddal: £4.00");
  });
});
