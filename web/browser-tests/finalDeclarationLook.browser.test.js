// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/finalDeclarationLook.browser.test.js
// The final declaration as a reader sees it on a phone: each business with the names of its columns and its ID on one line,
// the business table inside its box, and each reference once.

import { test, expect } from "@playwright/test";
import { serveRealSite, SITE_ORIGIN, declineConsent } from "./serveRealSite.js";
import { HMRC_SCOPE } from "./itsaSentRequests.js";

const CALCULATION_ID = "4557ecb5-fd32-48cc-81f5-e6acd1099f3c";
const BUSINESS_ID = "XAIS12345678901";
const CALCULATION = {
  metadata: { calculationId: CALCULATION_ID, calculationType: "intent-to-finalise", calculationTimestamp: "2026-12-14T13:03:44.000Z" },
  inputs: {
    incomeSources: {
      businessIncomeSources: [{ incomeSourceId: BUSINESS_ID, incomeSourceType: "self-employment", latestPeriodEndDate: "2026-04-05" }],
    },
  },
  calculation: {
    businessProfitAndLoss: [{ incomeSourceId: BUSINESS_ID, incomeSourceType: "self-employment", taxableProfit: 38270 }],
    taxCalculation: { totalIncomeTaxAndNicsDue: 6682 },
  },
};

async function openDeclaration(page, { width, language = "en" }) {
  await page.setViewportSize({ width, height: 900 });
  await serveRealSite(page, {
    signedIn: true,
    apiHandler: (url) => {
      if (url.pathname === "/api/v1/bundle") return { bundles: [{ bundleId: "resident-pro", allocated: true, tokensRemaining: 97 }] };
      if (url.pathname.endsWith("/final-declaration")) return { receiptId: "2026-12-14T13:20:05.123Z-r", correlationId: "a7c9f2d0" };
      if (url.pathname.endsWith("/calculation")) return CALCULATION;
      return {};
    },
  });
  await page.addInitScript(
    ([scope, siteLanguage]) => {
      localStorage.setItem("siteLanguage", siteLanguage);
      sessionStorage.setItem("hmrcGrantId", "0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f");
      sessionStorage.setItem("hmrcTokenScope", scope);
    },
    [HMRC_SCOPE, language],
  );
  await page.goto(`${SITE_ORIGIN}${language === "cy" ? "/cy" : ""}/hmrc/itsa/finalDeclaration.html`, { waitUntil: "load" });
  await declineConsent(page);
  await page.fill("#nino", "QQ123456C");
  await page.selectOption("#taxYear", "2025-26");
  await page.fill("#calculationId", CALCULATION_ID);
  await page.click("#retrieveBtn");
  await expect(page.locator("#businessesList table")).toBeVisible();
}

// The lines that a text stands on inside an element.
const linesOf = (locator, text) =>
  locator.evaluate((element, wanted) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.data.indexOf(wanted);
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + wanted.length);
      return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
    }
    return 0;
  }, text);

for (const [language, width, periodEnd, loss] of [
  ["en", 390, "Latest period end date", "Loss position"],
  ["en", 320, "Latest period end date", "Loss position"],
  ["cy", 390, "Dyddiad gorffen y cyfnod diweddaraf", "Sefyllfa colled"],
]) {
  test(`a business in the return has its column names and its ID on one line at ${width} wide (${language})`, async ({ page }) => {
    await openDeclaration(page, { width, language });
    const row = page.locator("#businessesList tbody tr");
    expect(await linesOf(row, BUSINESS_ID)).toBe(1);
    await expect(row.getByRole("rowheader")).toContainText(BUSINESS_ID);
    const shown = await row.locator("td").evaluateAll((cells) => cells.map((cell) => getComputedStyle(cell, "::before").content));
    expect(shown).toEqual([`"${periodEnd}"`, `"${loss}"`]);
  });
}

test("the business table ends inside its box at 320 wide", async ({ page }) => {
  await openDeclaration(page, { width: 320 });
  const businessId = page.locator("#declarationContainer .customer-copy-sheet .reference", { hasText: BUSINESS_ID });
  const sides = await businessId.locator("+ table.statement").evaluate((table) => {
    const sheet = table.closest(".customer-copy-sheet");
    return {
      table: table.getBoundingClientRect().right,
      box: sheet.getBoundingClientRect().right,
      hidden: sheet.scrollWidth - sheet.clientWidth,
    };
  });
  expect(sides.hidden).toBe(0);
  expect(sides.table).toBeLessThan(sides.box);
});

test("the calculation ID stands once before the declaration, and the National Insurance number has its spaces after it", async ({
  page,
}) => {
  await openDeclaration(page, { width: 1440 });
  const text = await page.locator("#declarationContainer").innerText();
  expect(text.split(CALCULATION_ID)).toHaveLength(2);
  await page.check("#declarationTick");
  await page.click("#submitDeclarationBtn");
  const result = page.locator("#finalDeclarationResults");
  await expect(result).toBeVisible();
  await expect(result).toContainText("QQ 12 34 56 C");
  await expect(result).not.toContainText("QQ123456C");
});

async function bestPracticeFaults(page) {
  await page.addScriptTag({ path: "node_modules/axe-core/axe.min.js" });
  return page.evaluate(async () => {
    const { violations } = await window.axe.run(document, { runOnly: ["best-practice"] });
    return violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(" ")).join(", ")}`);
  });
}

for (const [language, names] of [
  ["en", ["What to do next", "Your receipts and Income Tax"]],
  ["cy", ["Beth i’w wneud nesaf", "Eich derbynebau a Threth Incwm"]],
]) {
  test(`the result has one heading order, and a name of its own for each navigation (${language})`, async ({ page }) => {
    await openDeclaration(page, { width: 1440, language });
    await page.check("#declarationTick");
    await page.click("#submitDeclarationBtn");
    await expect(page.locator("#declarationCopy .customer-copy")).toBeVisible();
    expect(await bestPracticeFaults(page)).toEqual([]);
    const navigations = page.locator("#finalDeclarationResults nav");
    expect(await navigations.evaluateAll((navs) => navs.map((nav) => nav.getAttribute("aria-label")))).toEqual(names);
  });
}
