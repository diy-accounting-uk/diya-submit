// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/fileCompanyTaxReturn.firstReturn.browser.test.js
// Return 1 of a long period sent alone after HMRC accepted return 2, whose loss return 1 holds: from the receipt of
// return 2, in a browser that has nothing of the filing.

import path from "path";
import { test, expect } from "@playwright/test";
import { openFoldsAround } from "./ct600Folds.js";
import { pageScrollsSideways, recordScreenshotPath } from "./submissionRecordAssets.js";
import { PAGE_URL, previewAnswer, ESTABLISHED_PROFILE, serveRealSite, openForm, formValuesOnThePage } from "./companyTaxReturnForm.js";
import { lossGiven, lossReceived } from "@app/test-helpers/carriedBackLoss.js";
import { typeLongForm, IRMARKS, longSubmission, sendBoth } from "./companyTaxReturnSteps.js";

const FILING_ID = "0b8f3a52-6f1e-4c8e-9a47-5d2f7c1e4b10";
const SECOND_NAME = "2026-11-12T10:02:00.000Z-CORR0002.json";
const COMPANY = { companyNumber: "00000007", companyName: "Precision Code Ltd" };
const FORM_URL = `${PAGE_URL}?first=${encodeURIComponent(SECOND_NAME)}`;
const FILING_URL = `http://localhost:3000/companies-house/filings.html?receipt=${encodeURIComponent(SECOND_NAME)}`;
const refusedFirst = {
  correlationId: "CORR0001",
  status: "rejected",
  submittedAt: "2026-11-12T10:03:00.000Z",
  companyNumber: "00000007",
  periodStart: "2025-01-01",
  periodEnd: "2025-12-31",
  answeredAt: "2026-11-12T10:04:00.000Z",
  errors: [{ number: "3001", text: "Business validation errors" }],
  longPeriod: { filingId: FILING_ID, part: 1, parts: 2 },
};
const REFUSAL = { statusCode: "REJECT", businessErrors: [{ number: "9043", text: "Check box 435" }] };

// The allowances of the second period give it a loss, which goes back into the first.
async function typeLossCarriedBack(page) {
  await typeLongForm(page);
  await openFoldsAround(page, "annualInvestmentAllowanceAp2");
  await page.locator("#annualInvestmentAllowanceAp2").fill("40000");
  await openFoldsAround(page, "claimLossCarriedBackAp2");
  await page.locator("#claimLossCarriedBackAp2").check();
  await expect(page.locator("#lossCarriedBackAp2")).not.toHaveValue("0");
}

// The answers of the filing, and the two returns that Submit's own code gives them.
async function filing(page) {
  const previewRequests = [];
  await openForm(page, previewRequests, { requests: [], status: 200, body: {} });
  await typeLossCarriedBack(page);
  const values = await formValuesOnThePage(page);
  await page.locator("#previewBtn").click();
  await expect(page.locator("#previewView")).toBeVisible();
  const { body } = await previewAnswer(previewRequests.at(-1), ESTABLISHED_PROFILE);
  return { values, returns: body.returns };
}

/** Serves the account to another browser, which has no answers of the filing: the receipt of return 2 alone. */
async function anotherBrowser(page, browser, { returnsInProgress = [], receipts = [], practice } = {}) {
  const { values, returns } = await filing(page);
  const longPeriod = { filingId: FILING_ID, part: 2, parts: 2, periodOfAccountStart: "2025-01-01", periodOfAccountEnd: "2026-03-31" };
  const submission = longSubmission();
  delete submission.previewBody;
  submission.returnsInProgress = returnsInProgress;
  submission.receiptList = [
    ...receipts,
    { name: SECOND_NAME, timestamp: "2026-11-12T10:02:00.000Z", kind: "company-tax-return", companyNumber: "00000007", longPeriod },
  ];
  submission.receiptsByName = {
    [SECOND_NAME]: {
      kind: "company-tax-return",
      statusCode: "ACCEPT",
      correlationId: "CORR0002",
      irmark: IRMARKS.A2,
      longPeriod,
      company: COMPANY,
      filed: { boxes: returns[1].boxes },
      formRequest: { company: COMPANY, values },
    },
  };
  const other = await (await browser.newContext()).newPage();
  await serveRealSite(other, [], submission, practice);
  return { page: other, submission, returns, loss: returns[1].carryBack.amount };
}

async function openReturnOne(page) {
  await page.goto(FORM_URL, { waitUntil: "domcontentloaded" });
  await expect(page.locator("#acceptedReturnPanel")).toBeVisible({ timeout: 30_000 });
}

async function preview(page) {
  await page.locator("#declarationAccepted").check();
  await page.locator("#previewBtn").click();
}

async function setAllowance(page, amount) {
  await openFoldsAround(page, "annualInvestmentAllowance");
  await page.locator("#annualInvestmentAllowance").fill(amount);
}

const pounds = (amount) => amount.toLocaleString("en-GB");
const partsSent = ({ requests }) => requests.map(({ longPeriod }) => longPeriod.part);

test.describe("return 1 of 2 sent alone, after HMRC accepted return 2", () => {
  test("the filing of return 2 says that return 1 is not filed, and opens it with the loss, to send alone", async ({
    page: first,
    browser,
  }) => {
    const { page, submission, returns, loss } = await anotherBrowser(first, browser);
    await page.goto(FILING_URL, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#filingNotice")).toHaveText("Return 1 of 2 of this filing is not filed with HMRC. Send return 1 of 2", {
      timeout: 30_000,
    });
    await page.locator("#sendReturnLeftLink").click();
    const panel = page.locator("#acceptedReturnPanel");
    await expect(panel).toContainText("HMRC accepted return 2 of 2", { timeout: 30_000 });
    await expect(panel).toContainText("1 January 2026 to 31 March 2026");
    await expect(panel).toContainText(`Loss carried back into return 1£${pounds(loss)}.00`);
    await expect(panel).toContainText("CORR0002");
    await expect(page.locator("#returnLeftState")).toContainText("Submit holds no answer from HMRC to return 1 of 2.");
    await expect(page.locator("#formCompanyName")).toHaveText("Precision Code Ltd");
    for (const id of ["currentTurnover", "periodEnd", "annualInvestmentAllowanceAp2", "claimLossCarriedBackAp2", "loanAmount1Ap2"])
      await expect(page.locator(`#${id}`), id).toBeDisabled();
    for (const id of ["annualInvestmentAllowance", "mainPoolAllowances", "donationsPaid", "declarantName"])
      await expect(page.locator(`#${id}`), id).toBeEnabled();
    await expect(page.locator("#lossCarriedBackAp2")).toHaveValue(String(loss));
    await expect(page.locator("#declarationAccepted")).not.toBeChecked();

    await preview(page);
    await expect(page.locator("#sendStepHeading")).toHaveText("Send return 1 of 2 to HMRC", { timeout: 30_000 });
    await expect(page.locator("#submitReturnBtn")).toHaveText("Submit return 1 of 2 to HMRC");
    await expect(page.locator("#submissionCost")).toContainText("This return costs 1 token.");
    await expect(page.locator("#alreadySent")).toHaveText("HMRC accepted return 2 of 2. Return 1 of 2 has not been sent yet.");
    await sendBoth(page);
    await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return 1 of 2", { timeout: 30_000 });
    expect(partsSent(submission)).toEqual([1]);
    const [sent] = submission.requests;
    expect(sent.longPeriod).toEqual({ filingId: FILING_ID, part: 1 });
    expect(sent.reviewedBoxes).toEqual(returns[0].boxes);
    expect(sent.reviewedBoxes).toMatchObject({ 275: loss, 280: "yes" });
    expect(sent.figures.accountingPeriods[1].lossCarriedBack).toBe(loss);
    const { body } = await previewAnswer(sent, ESTABLISHED_PROFILE);
    expect(lossReceived(body.returns[0].computationsIxbrl)).toEqual({ period: "1 January 2026 to 31 March 2026", amount: loss });
    expect(lossGiven(returns[1].computationsIxbrl)).toBe(loss);
    expect(sent).not.toHaveProperty("amended");
    await expect(page.locator("#returnRecord .customer-copy-title")).toHaveText(["Your copy of the Company Tax Return 1 of 2"]);
    await expect(page.locator("#tryAgainBtn")).toBeHidden();
  });

  test("a change of return 1 that alters the loss is not sent, and one that leaves it goes", async ({ page: first, browser }) => {
    const { page, submission, loss } = await anotherBrowser(first, browser);
    await openReturnOne(page);
    // Allowances that leave return 1 less profit than the loss, so it can take only a part of it.
    await setAllowance(page, "95000");
    await expect(page.locator("#lossCarriedBackAp2")).not.toHaveValue(String(loss));
    const now = Number(await page.locator("#lossCarriedBackAp2").inputValue());
    await preview(page);
    await expect(page.locator("#statusMessagesContainer")).toContainText(
      `HMRC accepted return 2 with £${pounds(loss)} of its loss carried back into return 1, and with these answers return 1 takes £${pounds(now)}. Nothing has been sent.`,
      { timeout: 30_000 },
    );
    await expect(page.locator("#previewView")).toBeHidden();
    expect(submission.requests).toEqual([]);

    await setAllowance(page, "13000");
    await expect(page.locator("#lossCarriedBackAp2")).toHaveValue(String(loss));
    await preview(page);
    await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
    await sendBoth(page);
    await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return 1 of 2", { timeout: 30_000 });
    expect(partsSent(submission)).toEqual([1]);
    expect(submission.requests[0].reviewedBoxes).toMatchObject({ 275: loss, 690: 13000 });
  });

  test("a refused return 1 is corrected from its refusal, and a second refusal sends it alone again", async ({ page: first, browser }) => {
    const { page, submission } = await anotherBrowser(first, browser, { returnsInProgress: [refusedFirst] });
    await page.goto("http://localhost:3000/companies-house/filings.html?filing=CORR0001&kind=ct600", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#filingStatusNext")).toHaveText(
      "HMRC accepted return 2 of 2 of this filing, and return 1 of 2 is not filed. Correct return 1 and send it alone. Correct return 1 of 2",
      { timeout: 30_000 },
    );
    await page.locator("#filingStatusLoneLink").click();
    await expect(page.locator("#returnLeftState")).toHaveText("HMRC refused return 1 of 2. Correct it below, and send it alone.", {
      timeout: 30_000,
    });
    const accept = submission.poll;
    submission.poll = (correlationId) => ({ correlationId, ...REFUSAL });
    await setAllowance(page, "13000");
    await preview(page);
    await expect(page.locator("#alreadySent")).toHaveText(
      "HMRC accepted return 2 of 2 and refused return 1 of 2. The corrected return 1 has not been sent yet.",
      { timeout: 30_000 },
    );
    await sendBoth(page);
    await expect(page.locator("#returnErrors")).toContainText("send return 1 of 2 again", { timeout: 30_000 });
    submission.poll = accept;
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#annualInvestmentAllowance")).toHaveValue("13000", { timeout: 30_000 });
    await preview(page);
    await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
    await sendBoth(page);
    await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return 1 of 2", { timeout: 30_000 });
    expect(partsSent(submission)).toEqual([1, 1]);
  });

  test("with Submit's sign-in ended the form sends nothing, and opens once the person signs in", async ({ page: first, browser }) => {
    const { page, submission } = await anotherBrowser(first, browser);
    let hasEnded = true;
    await page.route("**/api/v1/hmrc/receipt**", (route) => (hasEnded ? route.fulfill({ status: 401, json: {} }) : route.fallback()));
    await page.goto(FORM_URL, { waitUntil: "domcontentloaded" });
    await expect
      .poll(async () => page.url().includes("/auth/login") || (await page.locator("#statusMessagesContainer").innerText()) !== "", {
        timeout: 30_000,
      })
      .toBe(true);
    await expect(page.locator("#acceptedReturnPanel")).toHaveCount(0);
    hasEnded = false;
    await openReturnOne(page);
    expect(submission.requests).toEqual([]);
  });

  test("a sign-in that ends at the send leaves return 1 unsent, and the receipt opens it again", async ({ page: first, browser }) => {
    const { page, submission, loss } = await anotherBrowser(first, browser);
    await openReturnOne(page);
    await preview(page);
    await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
    const reply = submission.reply;
    submission.reply = () => ({ status: 401, body: { message: "Unauthorized" } });
    await sendBoth(page);
    await expect.poll(() => submission.requests.length, { timeout: 30_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(1500);
    submission.reply = reply;
    const refusedSends = submission.requests.length;
    await openReturnOne(page);
    await expect(page.locator("#lossCarriedBackAp2")).toHaveValue(String(loss));
    await preview(page);
    await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
    await sendBoth(page);
    await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return 1 of 2", { timeout: 30_000 });
    expect(new Set(partsSent(submission))).toEqual(new Set([1]));
    expect(submission.requests).toHaveLength(refusedSends + 1);
  });

  for (const [what, setup, words] of [
    [
      "waits for HMRC",
      { returnsInProgress: [{ ...refusedFirst, status: "pending" }] },
      "HMRC has return 1 of 2, with correlation ID CORR0001",
    ],
    [
      "is accepted",
      {
        receipts: [
          {
            name: "1.json",
            timestamp: "2026-11-13T10:00:00.000Z",
            kind: "company-tax-return",
            longPeriod: { filingId: FILING_ID, part: 1 },
          },
        ],
      },
      "HMRC has accepted both returns of this filing",
    ],
  ])
    test(`nothing opens for a return 1 that ${what}`, async ({ page: first, browser }) => {
      const { page } = await anotherBrowser(first, browser, setup);
      await page.goto(FORM_URL, { waitUntil: "domcontentloaded" });
      await expect(page.locator("#statusMessagesContainer")).toContainText(words, { timeout: 30_000 });
      await expect(page.locator("#formView")).toBeHidden();
    });

  test("a return 1 that HMRC did not answer opens with what the helpdesk must say first", async ({ page: first, browser }) => {
    const { page } = await anotherBrowser(first, browser, { returnsInProgress: [{ ...refusedFirst, status: "no-answer" }] });
    await openReturnOne(page);
    await expect(page.locator("#returnLeftState")).toContainText(
      "only when HMRC's Online Services Helpdesk says that it does not have the return with correlation ID CORR0001.",
    );
  });

  test("in the tab that sent return 2, a corrected return 1 that alters the loss is not sent either", async ({ page }) => {
    const submission = longSubmission();
    delete submission.previewBody;
    const accept = submission.poll;
    submission.poll = (correlationId) => (correlationId === "CORR0001" ? { correlationId, ...REFUSAL } : accept(correlationId));
    await openForm(page, [], submission);
    await typeLossCarriedBack(page);
    const loss = Number(await page.locator("#lossCarriedBackAp2").inputValue());
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    await sendBoth(page);
    await expect(page.locator("#returnErrors")).toContainText("send return 1 of 2 again", { timeout: 30_000 });
    expect(partsSent(submission)).toEqual([2, 1]);
    for (const isReloaded of [false, true]) {
      if (isReloaded) await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator("#tryAgainBtn").click({ timeout: 30_000 });
      await page.locator("#backToFormBtn").click();
      await setAllowance(page, "95000");
      await preview(page);
      await expect(page.locator("#statusMessagesContainer")).toContainText(
        `HMRC accepted return 2 with £${pounds(loss)} of its loss carried back into return 1`,
        { timeout: 30_000 },
      );
      expect(partsSent(submission)).toEqual([2, 1]);
    }
  });

  for (const [width, language] of [
    [1280, "en"],
    [390, "cy"],
    [320, "en"],
  ])
    test(`the panel of return 2 passes axe and fits at ${width} px, ${language}`, async ({ page: first, browser }) => {
      const { page } = await anotherBrowser(first, browser, { returnsInProgress: [refusedFirst] });
      await page.setViewportSize({ width, height: 900 });
      await page.addInitScript((choice) => localStorage.setItem("siteLanguage", choice), language);
      await page.goto(language === "cy" ? FORM_URL.replace("/companies-house/", "/cy/companies-house/") : FORM_URL);
      const panel = page.locator("#acceptedReturnPanel");
      await expect(panel).toBeVisible({ timeout: 30_000 });
      await expect(panel).toContainText(language === "cy" ? "Derbyniodd CThEF Ffurflen 2 o 2" : "HMRC accepted return 2 of 2");
      await page.addScriptTag({ path: path.join(process.cwd(), "node_modules/axe-core/axe.min.js") });
      const violations = await page.evaluate(async () => {
        const results = await window.axe.run(document.querySelector("#acceptedReturnPanel"), {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] },
        });
        return results.violations.map(({ id }) => id);
      });
      expect(violations).toEqual([]);
      await panel.screenshot({ path: recordScreenshotPath("ct600-first-return-panel", width) });
      expect(await pageScrollsSideways(page)).toBe(false);
    });
});
