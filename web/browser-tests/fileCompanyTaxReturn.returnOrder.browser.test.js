// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/fileCompanyTaxReturn.returnOrder.browser.test.js
// The two returns of a long period in each order: return 1 first, and return 2 first when its loss is carried back into
// return 1. After each answer of HMRC, and after a reload, a return that HMRC accepted or holds is not sent again.

import { test, expect } from "@playwright/test";
import { LONG_PREVIEW, IRMARKS, longSubmission, reachLongReview, sendBoth } from "./companyTaxReturnSteps.js";

const accepted = (part) => `HMRC accepted the Company Tax Return ${part} of 2`;
const reference = (part) => `CORR000${part}`;
const REFUSAL = { statusCode: "REJECT", businessErrors: [{ number: "9043", text: "Check box 435" }] };

function previewWithCarryBack() {
  const preview = LONG_PREVIEW();
  const amount = 14681;
  preview.returns[0].boxes = { ...preview.returns[0].boxes, 275: amount, 280: "yes" };
  preview.returns[1].carryBack = { amount, priorPeriodStart: "2025-01-01", priorPeriodEnd: "2025-12-31", taxRepayable: 3890.46 };
  return preview;
}

// answers holds HMRC's answer to each return by its number, and a test changes it. A return with none is accepted.
function submissionFor(isCarriedBack, answers = {}) {
  const submission = longSubmission();
  const accept = submission.poll;
  if (isCarriedBack) submission.previewBody = previewWithCarryBack();
  submission.poll = (correlationId) => {
    const part = Number(correlationId.slice(-1));
    return answers[part] ? { correlationId, irmark: IRMARKS[`A${part}`], pollIntervalSeconds: 1, ...answers[part] } : accept(correlationId);
  };
  return submission;
}

const partsSent = ({ requests }) => requests.map(({ longPeriod }) => longPeriod.part);

async function sendAgain(page) {
  await page.locator("#tryAgainBtn").click();
  await expect(page.locator("#previewView")).toBeVisible();
  await sendBoth(page);
}

async function sendAfterReload(page) {
  await page.locator("#backToFormBtn").click();
  await page.locator("#declarationAccepted").check();
  await page.locator("#previewBtn").click();
  await expect(page.locator("#previewView")).toBeVisible();
  await sendBoth(page);
}

async function expectBothAccepted(page) {
  for (const part of [1, 2]) await expect(page.locator("#returnResult")).toContainText(accepted(part), { timeout: 30_000 });
}

for (const { name, first, next, isCarriedBack } of [
  { name: "return 1 first", first: 1, next: 2, isCarriedBack: false },
  { name: "return 2 first, because its loss is carried back into return 1", first: 2, next: 1, isCarriedBack: true },
]) {
  const other = `return ${next} of 2`;
  test.describe(name, () => {
    test("accepted: each goes once, the next one after HMRC accepts the first", async ({ page }) => {
      const answers = { [first]: { statusCode: "PENDING" } };
      const submission = submissionFor(isCarriedBack, answers);
      await reachLongReview(page, submission);
      await expect(page.locator("#longSendOrder")).toContainText(`You send return ${first} of 2, then return ${next} of 2.`);
      await expect(page.locator("#submitReturnBtn")).toHaveText(`Submit return ${first} of 2, then return ${next} of 2`);
      await sendBoth(page);
      const wait = page.locator("#returnWait");
      await expect(wait).toContainText(`HMRC has return ${first} of 2. Do not send it again.`);
      await expect(wait).toContainText(`Keep this page open. Return ${next} of 2 goes to HMRC when HMRC accepts return ${first} of 2.`);
      await expect(page.locator("#returnResult")).toContainText("Checking again");
      expect(partsSent(submission)).toEqual([first]);
      answers[next] = { statusCode: "PENDING" };
      delete answers[first];
      await expect(wait).toContainText(`HMRC has return ${next} of 2. Do not send it again.`, { timeout: 30_000 });
      await expect(page.locator("#returnResult")).toContainText(
        `Return ${next} of 2 ${reference(next)} is waiting to be checked. Checking again`,
      );
      delete answers[next];
      await expectBothAccepted(page);
      expect(partsSent(submission)).toEqual([first, next]);
      expect(submission.requests[1].longPeriod.filingId).toBe(submission.requests[0].longPeriod.filingId);
      await expect(page.locator("#tryAgainBtn")).toBeHidden();
    });

    test("the first is rejected: the other is not sent, and both go from the review", async ({ page }) => {
      const answers = { [first]: REFUSAL };
      const submission = submissionFor(isCarriedBack, answers);
      await reachLongReview(page, submission);
      await sendBoth(page);
      await expect(page.locator("#returnErrors")).toContainText(`send return ${first} of 2 again`, { timeout: 30_000 });
      expect(partsSent(submission)).toEqual([first]);
      delete answers[first];
      await sendAgain(page);
      await expectBothAccepted(page);
      expect(partsSent(submission)).toEqual([first, first, next]);
    });

    test("the first has no answer: the other is not sent, and the page asks for the helpdesk's word first", async ({ page }) => {
      const submission = submissionFor(isCarriedBack, { [first]: { statusCode: "NO_ANSWER" } });
      await reachLongReview(page, submission);
      await sendBoth(page);
      const result = page.locator("#returnResult");
      await expect(result).toContainText(`HMRC gave no final answer to return ${first} of 2`, { timeout: 30_000 });
      await expect(result).toContainText(`Return ${next} of 2 has not been sent. You send it after HMRC accepts return ${first} of 2.`);
      await expect(page.locator("#tryAgainBtn")).toHaveText("HMRC does not have it: check the return and send it again");
      expect(partsSent(submission)).toEqual([first]);
    });

    test("a reload while HMRC checks the first asks for its answer, and only the other is left to send", async ({ page }) => {
      const answers = { [first]: { statusCode: "PENDING" } };
      const submission = submissionFor(isCarriedBack, answers);
      await reachLongReview(page, submission);
      await sendBoth(page);
      await expect(page.locator("#returnResult")).toContainText("Checking again", { timeout: 30_000 });
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("#returnWait")).toContainText(`HMRC has return ${first} of 2. Do not send it again.`, { timeout: 30_000 });
      delete answers[first];
      await expect(page.locator("#sendStepHeading")).toHaveText(`Send ${other} to HMRC`, { timeout: 30_000 });
      await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
      expect(partsSent(submission)).toEqual([first]);
      await sendAfterReload(page);
      await expectBothAccepted(page);
      expect(partsSent(submission)).toEqual([first, next]);
    });

    test("a reload once the first is accepted sends the other alone", async ({ page }) => {
      const submission = submissionFor(isCarriedBack);
      const reply = submission.reply;
      let isDown = true;
      submission.reply = (body) => {
        if (body.longPeriod.part !== next || !isDown) return reply(body);
        return {
          status: 422,
          body: { message: "HMRC did not acknowledge the Company Tax Return", error: { errors: [{ number: "1046" }] } },
        };
      };
      await reachLongReview(page, submission);
      await sendBoth(page);
      await expect.poll(() => partsSent(submission), { timeout: 30_000 }).toEqual([first, next]);
      await expect(page.locator("#failureDetail")).toBeVisible();
      isDown = false;
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("#sendStepHeading")).toHaveText(`Send ${other} to HMRC`);
      await expect(page.locator("#alreadySent")).toHaveText(
        `HMRC accepted return ${first} of 2. Return ${next} of 2 has not been sent yet.`,
      );
      await sendAfterReload(page);
      await expectBothAccepted(page);
      expect(partsSent(submission)).toEqual([first, next, next]);
    });

    for (const { answer, statusCode, words } of [
      { answer: "rejected", ...REFUSAL, words: `HMRC accepted return ${first} of 2 and refused return ${next} of 2.` },
      { answer: "not answered", statusCode: "NO_ANSWER", words: `with correlation ID ${reference(next)}` },
    ])
      test(`the other is ${answer}: the accepted one keeps its answers, and only the other goes again`, async ({ page }) => {
        const answers = { [next]: statusCode === "REJECT" ? REFUSAL : { statusCode } };
        const submission = submissionFor(isCarriedBack, answers);
        await reachLongReview(page, submission);
        await sendBoth(page);
        await expect(page.locator("#tryAgainBtn")).toBeVisible({ timeout: 30_000 });
        expect(partsSent(submission)).toEqual([first, next]);
        const colourOf = (text) => page.getByRole("heading", { name: text }).evaluate((title) => getComputedStyle(title).color);
        if (statusCode === "REJECT") {
          expect(await colourOf(accepted(first))).not.toBe(await colourOf(`HMRC rejected the Company Tax Return ${next} of 2`));
        }

        await page.locator("#tryAgainBtn").click();
        await expect(page.locator("#alreadySent")).toContainText(words);
        await page.locator("#backToFormBtn").click();
        await expect(page.locator("#returnLockNote")).toContainText(`Return ${first} is filed with HMRC`);
        const columns = {
          1: ["mainPoolAllowances", "donationsPaid"],
          2: ["mainPoolAllowancesAp2", "claimLossCarriedBackAp2", "loanAmount1Ap2"],
        };
        for (const id of ["currentTurnover", "periodEnd", "depreciation", ...columns[first]])
          await expect(page.locator(`#${id}`), id).toBeDisabled();
        for (const id of columns[next].filter((id) => !id.startsWith("claim"))) await expect(page.locator(`#${id}`), id).toBeEnabled();
        await expect(page.locator("#declarantName")).toBeEnabled();

        delete answers[next];
        await page.locator("#previewBtn").click();
        await expect(page.locator("#submitReturnBtn")).toHaveText(`Submit ${other} to HMRC`);
        await sendBoth(page);
        await expectBothAccepted(page);
        expect(partsSent(submission)).toEqual([first, next, next]);
      });
  });
}
