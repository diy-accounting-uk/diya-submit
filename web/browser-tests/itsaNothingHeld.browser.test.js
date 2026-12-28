// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaNothingHeld.browser.test.js
// A person back from HMRC's sign-in gets an empty form, and a line that says so, when HMRC holds nothing for the year.

import { test, expect } from "@playwright/test";
import { openItsaPage } from "./itsaHmrcAccountPages.js";

const PAGES = [
  {
    file: "lossesAndClaims.html",
    pending: {
      key: "pendingLossesLoadRequest",
      request: { nino: "AA123456A", businessId: "XBIS12345678901", taxYear: "2025-26", typeOfBusiness: "self-employment" },
    },
    form: "#lossesEditForm",
    figure: "#broughtForwardLosses",
    english: "HMRC has no losses or claims on file yet for this business and tax year.",
    welsh: "Nid oes gan CThEF golledion na hawliadau ar ffeil eto ar gyfer y busnes hwn a’r flwyddyn dreth hon.",
  },
  {
    file: "taxLiabilityAdjustments.html",
    pending: { key: "pendingAdjustmentsLoadRequest", request: { nino: "AA123456A", taxYear: "2025-26" } },
    form: "#adjustmentsEditForm",
    figure: "#incomeTax",
    english: "HMRC has no tax liability adjustments on file yet for this tax year.",
    welsh: "Nid oes gan CThEF addasiadau i’r rhwymedigaeth dreth ar ffeil eto ar gyfer y flwyddyn dreth hon.",
  },
];

for (const [language, loading] of [
  ["English", "Loading losses and claims"],
  ["Welsh", "Wrthi’n llwytho’r colledion"],
]) {
  test(`the losses page in ${language} no longer says that it loads once it says that HMRC holds nothing`, async ({ page }) => {
    const [{ file, pending, english, welsh }] = PAGES;
    const isWelsh = language === "Welsh";
    await openItsaPage(page, file, { synthetic: false, hmrcAnswer: 404, pending, welsh: isWelsh });
    const messages = page.locator("#statusMessagesContainer");
    await expect(messages).toContainText(isWelsh ? welsh : english, { timeout: 10_000 });
    await expect(messages).not.toContainText(loading);
  });
}

for (const { file, pending, form, figure, english, welsh } of PAGES) {
  test.describe(`${file}, back from HMRC's sign-in`, () => {
    for (const [language, line] of [
      ["English", english],
      ["Welsh", welsh],
    ]) {
      test(`opens an empty form in ${language} when HMRC holds nothing, and keeps HMRC's permission`, async ({ page }) => {
        const seen = await openItsaPage(page, file, { synthetic: false, hmrcAnswer: 404, pending, welsh: language === "Welsh" });
        await expect(page.locator(form)).toBeVisible({ timeout: 10_000 });
        await expect(page.locator(figure)).toHaveValue("0");
        await expect(page.locator("#statusMessagesContainer")).toContainText(line);
        await expect(page.locator("#statusMessagesContainer")).not.toContainText(/Failed|Methwyd/);
        expect(seen.hmrcCalls).toHaveLength(1);
        const kept = await page.evaluate((key) => [sessionStorage.getItem(key), sessionStorage.getItem("hmrcGrantId")], pending.key);
        expect(kept[0]).toBeNull();
        expect(kept[1]).toBeTruthy();
      });
    }

    test("says that the load failed, and no longer that it loads, when HMRC does not answer", async ({ page }) => {
      await openItsaPage(page, file, { synthetic: false, hmrcAnswer: 500, pending });
      await expect(page.locator("#statusMessagesContainer")).toContainText("HMRC is unavailable", { timeout: 10_000 });
      await expect(page.locator("#statusMessagesContainer")).not.toContainText("Loading");
      await expect(page.locator(form)).toBeHidden();
    });
  });
}
