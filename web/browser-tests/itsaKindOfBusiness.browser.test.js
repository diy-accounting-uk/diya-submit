// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaKindOfBusiness.browser.test.js
// The kind of business decides what an Income Tax page shows and is part of what it sends, and a reader's language
// changes neither.

import { test, expect } from "@playwright/test";
import { openSignedInPage } from "./ukPropertyBooks.js";
import { openOnReturnFor } from "./hmrcSignInReturn.js";

const LOSSES_API = "/api/v1/hmrc/itsa/losses-and-claims";
const OBLIGATIONS_API = "/api/v1/hmrc/itsa/obligations";
const TRIGGER_API = "/api/v1/hmrc/itsa/bsas/trigger";

const HELD = {
  losses: { broughtForwardLosses: 100 },
  claims: { carryBack: { previousYearGeneralIncome: 300 } },
};

const HELD_AGAINST_OTHER_INCOME = {
  losses: {},
  claims: { carryForward: { currentYearLosses: 700 }, carrySideways: { currentYearGeneralIncome: 90 } },
};

async function loadAs(page, typeOfBusiness) {
  await identify(page);
  await page.locator("#typeOfBusiness").selectOption(typeOfBusiness);
  await page.locator("#loadBtn").click();
  await expect(page.locator("#lossesEditForm")).toBeVisible();
}

async function identify(page) {
  await page.locator("#nino").fill("QQ123456C");
  await page.locator("#businessId").fill("XBIS12345678901");
  await page.locator("#taxYear").selectOption("2025-26");
}

for (const [language, folder] of [
  ["English", ""],
  ["Welsh", "../../cy/hmrc/itsa/"],
]) {
  test.describe(`The kind of business on a page in ${language}`, () => {
    const openLosses = (page) => openSignedInPage(page, `${folder}lossesAndClaims.html`, { answers: { [LOSSES_API]: HELD } });

    test("a sole trader sees the carry-back claim that HMRC holds, and sends it with a new one", async ({ page }) => {
      const sent = await openLosses(page);
      await identify(page);
      await page.locator("#typeOfBusiness").selectOption("self-employment");
      await page.locator("#loadBtn").click();
      await expect(page.locator("#carryBackSection")).toBeVisible();
      await expect(page.locator("#previousYearGeneralIncome")).toHaveValue("300");

      await page.locator("#earlyYearLosses").fill("250");
      await page.locator("#saveBtn").click();
      await expect.poll(() => sent.length).toBe(1);
      expect(sent[0].body.typeOfBusiness).toBe("self-employment");
      expect(sent[0].body.claims).toEqual({ carryBack: { previousYearGeneralIncome: 300, earlyYearLosses: 250 } });
    });

    test("a landlord sees no carry-back claim", async ({ page }) => {
      await openLosses(page);
      await identify(page);
      await page.locator("#typeOfBusiness").selectOption("uk-property");
      await page.locator("#loadBtn").click();
      await expect(page.locator("#lossesEditForm")).toBeVisible();
      await expect(page.locator("#carryBackSection")).toBeHidden();
    });

    for (const typeOfBusiness of ["uk-property", "foreign-property"]) {
      test(`a ${typeOfBusiness} business is offered other income only for a loss with allowances`, async ({ page }) => {
        const sent = await openLosses(page);
        await loadAs(page, typeOfBusiness);
        await expect(page.locator("#carrySidewaysSection")).toBeHidden();
        await expect(page.locator("#lossFromAllowances")).not.toBeChecked();

        await page.locator("#currentYearLosses").fill("250");
        await page.locator("#lossFromAllowances").check();
        await expect(page.locator("#carrySidewaysSection")).toBeVisible();
        await page.locator("#currentYearGeneralIncome").fill("60");
        await page.locator("#saveBtn").click();
        await expect.poll(() => sent.length).toBe(1);
        expect(sent[0].body.claims).toEqual({
          carryForward: { currentYearLosses: 250 },
          carrySideways: { currentYearGeneralIncome: 60 },
        });
      });

      test(`a ${typeOfBusiness} claim that is put out of sight again is not sent and shows no error`, async ({ page }) => {
        const sent = await openLosses(page);
        await loadAs(page, typeOfBusiness);
        await page.locator("#currentYearLosses").fill("250");
        await page.locator("#lossFromAllowances").check();
        await page.locator("#currentYearGeneralIncome").fill("sixty");
        await page.locator("#lossFromAllowances").uncheck();
        await expect(page.locator("#carrySidewaysSection")).toBeHidden();
        await page.locator("#saveBtn").click();
        await expect.poll(() => sent.length).toBe(1);
        expect(sent[0].body.claims).toEqual({ carryForward: { currentYearLosses: 250 } });
      });

      test(`a ${typeOfBusiness} claim that HMRC holds is in sight, and is sent again`, async ({ page }) => {
        const sent = await openSignedInPage(page, `${folder}lossesAndClaims.html`, {
          answers: { [LOSSES_API]: HELD_AGAINST_OTHER_INCOME },
        });
        await loadAs(page, typeOfBusiness);
        await expect(page.locator("#lossFromAllowances")).toBeChecked();
        await expect(page.locator("#currentYearGeneralIncome")).toBeVisible();
        await expect(page.locator("#currentYearGeneralIncome")).toHaveValue("90");
        await page.locator("#saveBtn").click();
        await expect.poll(() => sent.length).toBe(1);
        expect(sent[0].body.claims).toEqual(HELD_AGAINST_OTHER_INCOME.claims);
      });
    }

    test("a sole trader is offered other income with no question about allowances", async ({ page }) => {
      await openLosses(page);
      await loadAs(page, "self-employment");
      await expect(page.locator("#carrySidewaysSection")).toBeVisible();
      await expect(page.locator("#lossFromAllowances")).toBeHidden();
    });

    for (const { typeOfBusiness, showsCarryBack } of [
      { typeOfBusiness: "self-employment", showsCarryBack: true },
      { typeOfBusiness: "uk-property", showsCarryBack: false },
    ]) {
      test(`the form has the kind ${typeOfBusiness} again after HMRC's sign-in`, async ({ page }) => {
        const pending = { nino: "QQ123456C", businessId: "XBIS12345678901", taxYear: "2025-26", typeOfBusiness };
        await page.addInitScript((held) => {
          if (sessionStorage.getItem("signInMade")) return;
          sessionStorage.setItem("signInMade", "true");
          sessionStorage.setItem("pendingLossesLoadRequest", held);
        }, JSON.stringify(pending));
        await openOnReturnFor(page, { pendingLossesLoadRequest: pending });
        await openLosses(page);
        await expect(page.locator("#lossesEditForm")).toBeVisible();
        await expect(page.locator("#typeOfBusiness")).toHaveValue(typeOfBusiness);
        await expect(page.locator("#carryBackSection")).toBeVisible({ visible: showsCarryBack });
      });
    }

    test("a sole trader's year-end summary is asked for by the kind that HMRC knows", async ({ page }) => {
      const asked = [];
      page.on("request", (request) => {
        const url = new URL(request.url());
        if (url.pathname === OBLIGATIONS_API) asked.push(url.searchParams.get("typeOfBusiness"));
      });
      const sent = await openSignedInPage(page, `${folder}adjustments.html`, {
        answers: { [OBLIGATIONS_API]: { obligations: [] }, [TRIGGER_API]: { calculationId: "717f3a7a-db8e-11e9-8a34-2a2ae2dbcce4" } },
      });
      await identify(page);
      await page.locator("#accountingPeriodStartDate").fill("2025-04-06");
      await page.locator("#accountingPeriodEndDate").fill("2026-04-05");
      await page.locator("#itsaBsasTriggerForm button[type=submit]").click();
      await expect.poll(() => sent.length).toBe(1);
      expect(asked).toEqual(["self-employment"]);
      expect(sent[0].body.typeOfBusiness).toBe("self-employment");
    });
  });
}
