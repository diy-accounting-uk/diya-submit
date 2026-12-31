// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/fileCompanyTaxReturn.alone.browser.test.js
//
// The Company Tax Return page opened for HMRC alone, and the company found by its name.

import { test, expect } from "@playwright/test";
import {
  ACCEPTED_RETURN,
  PAGE_URL,
  completeTheAnswersTheBookLeaves,
  dropBook,
  formValuesOnThePage,
  openForm,
  savedDraft,
  serveRealSite,
} from "./companyTaxReturnForm.js";

const ALONE_URL = `${PAGE_URL}?sendTo=hmrc`;
const WELSH_URL = PAGE_URL.replace("/companies-house/", "/cy/companies-house/");
const PRECISION = { title: "PRECISION CODE LTD", companyNumber: "00000007", companyStatus: "active" };
const PRECISE = { title: "PRECISE CODERS LTD", companyNumber: "00000008", companyStatus: "dissolved" };

async function searchAnswers(page, answer) {
  const searches = [];
  await page.route("**/api/v1/companies-house/search?*", async (route) => {
    searches.push(new URL(route.request().url()).searchParams.get("q"));
    const { status = 200, body } = typeof answer === "function" ? answer(searches.length) : answer;
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return searches;
}

async function openCompanyStep(page, answer, url = PAGE_URL) {
  await serveRealSite(page);
  const searches = await searchAnswers(page, answer);
  await page.goto(url, { waitUntil: "networkidle" });
  return searches;
}

test.describe("The Company Tax Return opened for HMRC alone", () => {
  test("leaves out the question of where the accounts go, and answers it", async ({ page }) => {
    await openForm(page, [], undefined, { pageUrl: ALONE_URL });
    await expect(page.locator("#section-sendTo")).toBeHidden();
    expect((await formValuesOnThePage(page)).sendTo).toBe("hmrc");
  });

  test("with no query, asks the question", async ({ page }) => {
    await openForm(page);
    await expect(page.locator("#section-sendTo")).toBeVisible();
    await page.locator("#sendToBoth").check();
    await expect(page.locator("#sendToBoth")).toBeChecked();
  });

  test("answers over a draft that holds the other answer, and keeps its own answer through a reload", async ({ page }) => {
    await openForm(page);
    await page.locator("#utr").fill("8596148860");
    await page.locator("#sendToBoth").check();
    await expect.poll(async () => (await savedDraft(page))?.values.sendTo).toBe("both");

    for (let visit = 0; visit < 2; visit += 1) {
      await page.goto("about:blank");
      await page.goto(ALONE_URL, { waitUntil: "domcontentloaded" });
      await page.locator("#companyNumber").fill("00000007");
      await page.locator("#companyLookupBtn").click();
      await page.locator("#draftRestoreBtn").click();
      await expect(page.locator("#utr")).toHaveValue("8596148860");
      await expect(page.locator("#section-sendTo")).toBeHidden();
      expect((await formValuesOnThePage(page)).sendTo).toBe("hmrc");
      await expect.poll(async () => (await savedDraft(page))?.values.sendTo).toBe("hmrc");
    }
  });

  test("keeps the question out after the company is changed", async ({ page }) => {
    await openForm(page, [], undefined, { pageUrl: ALONE_URL });
    await page.locator("#changeCompanyLink").click();
    await page.locator("#companyNumber").fill("00000007");
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#formView")).toBeVisible();
    await expect(page.locator("#section-sendTo")).toBeHidden();
  });

  test("files the return with HMRC and sends nothing to Companies House", async ({ page }) => {
    test.setTimeout(180_000);
    const submission = { requests: [], status: 200, body: ACCEPTED_RETURN };
    const companiesHouseSends = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/api/v1/companies-house/")) companiesHouseSends.push(request.url());
    });
    await openForm(page, [], submission, { pageUrl: ALONE_URL });
    await dropBook(page);
    await completeTheAnswersTheBookLeaves(page);
    await expect(page.locator("#section-sendTo")).toBeHidden();
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    await expect(page.locator("#reviewSendTo")).toBeEmpty();
    await page.locator("#gatewayUserId").fill("CTUser100");
    await page.locator("#gatewayPassword").fill("password");
    await page.locator("#submitReturnBtn").click();
    await expect(page.locator("#resultView")).toBeVisible();
    await expect.poll(() => submission.requests.length).toBe(1);
    expect(submission.requests[0].jointFilingId).toBeUndefined();
    expect(companiesHouseSends).toEqual([]);
  });
});

test.describe("The company on the Company Tax Return, by its name", () => {
  test("a number is looked up with no search, as typed with or without its zeros", async ({ page }) => {
    const searches = await openCompanyStep(page, { body: { items: [], totalResults: 0 } });
    await page.locator("#companyNumber").fill("7");
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#formView")).toBeVisible();
    await expect(page.locator("#formCompanyNumber")).toHaveText("00000007");
    expect(searches).toEqual([]);
  });

  test("a name lists the companies, and the keyboard chooses one", async ({ page }) => {
    const searches = await openCompanyStep(page, { body: { items: [PRECISE, PRECISION], totalResults: 2 } });
    await page.locator("#companyNumber").focus();
    await page.keyboard.type("Precision Code");
    await page.keyboard.press("Enter");
    await expect(page.locator("#companyChoice [role=status]")).toHaveText("2 companies match “Precision Code”. Choose one.");
    await expect(page.locator("#companyChoice button")).toHaveText([
      "PRECISE CODERS LTD (00000008), Dissolved",
      "PRECISION CODE LTD (00000007), Active",
    ]);
    expect(searches).toEqual(["Precision Code"]);
    await expect(page.locator("#companyView")).toBeVisible();

    await page.locator("#companyLookupBtn").focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(page.locator("#companyChoice button").nth(1)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#formView")).toBeVisible();
    await expect(page.locator("#formCompanyName")).toHaveText("Precision Code Ltd");
    await expect(page.locator("#companyNumber")).toHaveValue("00000007");
  });

  test("says when more companies match than the list holds, and when none does", async ({ page }) => {
    await openCompanyStep(page, (search) => ({
      body: search === 1 ? { items: [PRECISION], totalResults: 40 } : { items: [], totalResults: 0 },
    }));
    const said = page.locator("#companyChoice [role=status]");
    await page.locator("#companyNumber").fill("Precision");
    await page.locator("#companyLookupBtn").click();
    await expect(said).toContainText("enter more of the name to find others");
    await page.locator("#companyNumber").fill("Nobody at all");
    await page.locator("#companyLookupBtn").click();
    await expect(said).toHaveText("Companies House has no company that matches “Nobody at all”. Check the name, or enter the number.");
    await expect(page.locator("#companyChoice button")).toHaveCount(0);
  });

  for (const [status, text] of [
    [400, "Enter at least 2 characters of the company's name, or its number."],
    [429, "Too many Companies House lookups just now. Try again in a few minutes."],
    [502, "Companies House did not answer. Try again in a few minutes."],
  ]) {
    test(`says why a search answered ${status} lists nothing`, async ({ page }) => {
      await openCompanyStep(page, { status, body: { message: "refused" } });
      await page.locator("#companyNumber").fill("P");
      await page.locator("#companyLookupBtn").click();
      await expect(page.locator("#statusMessagesContainer")).toContainText(text);
      await expect(page.locator("#companyChoice button")).toHaveCount(0);
    });
  }

  test("an empty field asks for the number or the name", async ({ page }) => {
    await openCompanyStep(page, { body: { items: [], totalResults: 0 } });
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#companyNumber-error")).toContainText("Enter the company's number or its name");
  });

  test("an emptied field takes away the companies of the name before it", async ({ page }) => {
    await openCompanyStep(page, { body: { items: [PRECISE, PRECISION], totalResults: 2 } });
    await page.locator("#companyNumber").fill("Precision Code");
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#companyChoice button")).toHaveCount(2);
    await page.locator("#companyNumber").fill("");
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#companyNumber-error")).toContainText("Enter the company's number or its name");
    await expect(page.locator("#companyChoice [role=status]")).toBeEmpty();
    await expect(page.locator("#companyChoice button")).toHaveCount(0);
  });

  test("the Welsh page lists the companies in Welsh", async ({ page }) => {
    await openCompanyStep(page, { body: { items: [PRECISION], totalResults: 1 } }, WELSH_URL);
    await expect(page.locator("label[for=companyNumber]")).toHaveText("Rhif neu enw’r cwmni");
    await page.locator("#companyNumber").fill("Precision Code");
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#companyChoice [role=status]")).toHaveText(
      "Mae 1 cwmni yn cyfateb i “Precision Code”. Dewiswch ef i fynd ymlaen.",
    );
  });
});
