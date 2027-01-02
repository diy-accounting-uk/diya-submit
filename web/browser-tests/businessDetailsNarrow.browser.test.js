// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/businessDetailsNarrow.browser.test.js
// The list of businesses on a phone, with the real styles: each business ID stays on one line.

import { test, expect } from "@playwright/test";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { openSignedInPage } from "./ukPropertyBooks.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const BUSINESSES = [
  { typeOfBusiness: "self-employment", tradingName: "Marlow Joinery", businessId: "XAIS12345678910" },
  { typeOfBusiness: "foreign-property", businessId: "XFIS12345678913" },
];

for (const file of ["businessDetails.html", "../../cy/hmrc/itsa/businessDetails.html"]) {
  test(`${file} keeps each business ID on one line`, async ({ page }) => {
    await openSignedInPage(page, file, { answers: { "/api/v1/hmrc/itsa/business/details": { listOfBusinesses: BUSINESSES } } });
    await page.locator("#nino").fill("QQ123456C");
    await page.locator("#retrieveBtn").click();
    await expect(page.locator("#businessDetailsTable tbody tr")).toHaveCount(2);
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const lines = await page.locator("#businessDetailsTable td[id$=-id]").evaluateAll((cells) =>
        cells.map((cell) => {
          const text = document.createRange();
          text.selectNodeContents(cell);
          return text.getClientRects().length;
        }),
      );
      expect(lines, `at ${width} wide`).toEqual([1, 1]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    }
  });
}
