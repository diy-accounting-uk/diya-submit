// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// behaviour-tests/laterFormatBook.behaviour.test.js
//
// A company's diya-gl/5 DIYA-GL book, which names its accounts by their long codes, from a link to the
// VAT form. The link opens it, the person saves this browser's copy to their account from the Accounting
// list, opens it from there and files its VAT return, and the form holds the figures of the same book
// with its short codes. A local server keeps the account's books in a bucket of its own.

import { test } from "./helpers/playwrightTestWithout.js";
import { cancelLaneTestSubscriptions } from "./helpers/stripeTestTeardown.js";
import { expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadDiyaGlData } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-loader.js";
import { deriveVatReturn } from "@diy-accounting-uk/diya-gl/dist/app/lib/derivations/index.js";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { FRAGMENT_KEY, bookFragment } from "../web/public/lib/diya-gl-link.js";
import {
  addOnPageLogging,
  getEnvVarAndLog,
  runLocalDynamoDb,
  runLocalHttpServer,
  runLocalOAuth2Server,
  takeScreenshot,
  timestamp,
} from "./helpers/behaviour-helpers.js";
import { runLocalDiyaGlBucket } from "./helpers/localDiyaGlBucket.js";
import { ensureBundleViaCheckout, goToBundlesPage, waitForBundleWebhookActivation } from "./steps/behaviour-bundle-steps.js";
import {
  accountingRow,
  callSubmitApi,
  deleteEveryAccountBook,
  goToAccountingPage,
  openBookFromList,
  putListedBookInAccount,
  signInOnSubmit,
} from "./steps/behaviour-accounting-steps.js";

dotenvConfigIfNotBlank({ path: ".env" });

const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "../mcp/test/fixtures");
const LONG_CODE_BOOK = path.join(fixtures, "brickwork-pro-ltd-vat-long-codes");
const SHORT_CODE_BOOK = path.join(fixtures, "brickwork-pro-ltd-vat");
const BUSINESS_NAME = "BrickWork Pro Ltd";

const screenshotPath = "target/behaviour-test-results/screenshots/later-format-book-behaviour-test";

const originalEnv = { ...process.env };

const envFilePath = getEnvVarAndLog("envFilePath", "DIY_SUBMIT_ENV_FILEPATH", null);
const httpServerPort = getEnvVarAndLog("serverPort", "TEST_SERVER_HTTP_PORT", 3000);
const runTestServer = getEnvVarAndLog("runTestServer", "TEST_SERVER_HTTP", null);
const runMockOAuth2 = getEnvVarAndLog("runMockOAuth2", "TEST_MOCK_OAUTH2", null);
const testAuthProvider = getEnvVarAndLog("testAuthProvider", "TEST_AUTH_PROVIDER", null);
const testAuthUsername = getEnvVarAndLog("testAuthUsername", "TEST_AUTH_USERNAME", null);
const testAuthPassword = getEnvVarAndLog("testAuthPassword", "TEST_AUTH_PASSWORD", null);
const baseUrl = getEnvVarAndLog("baseUrl", "DIY_SUBMIT_BASE_URL", null);
const runDynamoDb = getEnvVarAndLog("runDynamoDb", "TEST_DYNAMODB", null);
const bundleTableName = getEnvVarAndLog("bundleTableName", "BUNDLE_DYNAMODB_TABLE_NAME", null);
const hmrcApiRequestsTableName = getEnvVarAndLog("hmrcApiRequestsTableName", "HMRC_API_REQUESTS_DYNAMODB_TABLE_NAME", null);
const receiptsTableName = getEnvVarAndLog("receiptsTableName", "RECEIPTS_DYNAMODB_TABLE_NAME", null);

let mockOAuth2Process;
let serverProcess;
let dynamoControl;
let bucketControl;

test.setTimeout(300_000);

test.beforeEach(async ({}, testInfo) => {
  testInfo.annotations.push({ type: "test-id", description: "diyaGlBehaviour" });
});

test.beforeAll(async () => {
  if (!envFilePath) {
    throw new Error("Environment variable DIY_SUBMIT_ENV_FILEPATH is not set, assuming no environment; not attempting tests.");
  }

  process.env = { ...originalEnv };

  dynamoControl = await runLocalDynamoDb(runDynamoDb, bundleTableName, hmrcApiRequestsTableName, receiptsTableName);
  bucketControl = await runLocalDiyaGlBucket(runTestServer);
  mockOAuth2Process = await runLocalOAuth2Server(runMockOAuth2);
  serverProcess = await runLocalHttpServer(runTestServer, httpServerPort);
});

test.afterAll(async () => {
  if (serverProcess) serverProcess.kill();
  if (mockOAuth2Process) mockOAuth2Process.kill();
  await bucketControl?.stop();
  try {
    await dynamoControl?.stop?.();
  } catch {}
  await cancelLaneTestSubscriptions({ email: testAuthUsername });
});

const booksInAccount = async (page) => (await callSubmitApi(page, "diya-gl")).body.books;

async function openBookFromLink(page) {
  await test.step("The user opens the diya-gl/5 book from a link", async () => {
    const toml = fs.readFileSync(path.join(LONG_CODE_BOOK, "book.toml"), "utf8");
    expect(toml).toContain('"diya-gl:formatVersion" = "diya-gl/5"');
    const lines = fs.readFileSync(path.join(LONG_CODE_BOOK, "lines.jsonl"), "utf8");
    await page.goto(new URL(`accounting/ltd.html#${FRAGMENT_KEY}=${await bookFragment({ toml, lines })}`, baseUrl).toString());
    await expect(page.getByRole("navigation", { name: "Book views" })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText(BUSINESS_NAME).first()).toBeVisible();
    // The page writes the book to this browser's store before a person can leave.
    await expect
      .poll(() => page.evaluate(async () => (await window.DiyaGlAutosave.listBooks()).map(({ name }) => name)), { timeout: 30_000 })
      .toEqual([BUSINESS_NAME]);
    await takeScreenshot(page, { path: `${screenshotPath}/${timestamp()}-opened-from-link.png` });
  });
}

/** Chooses "File this VAT return" in the open book and answers the page of the VAT form that it opens. */
async function sendVatReturnToTheForm(page) {
  return test.step("The user sends the book's VAT return to the VAT form", async () => {
    const views = page.getByRole("navigation", { name: "Book views" });
    await views.getByRole("button", { name: "Tax and filing" }).click();
    await views
      .getByRole("link", { name: /VAT return/ })
      .first()
      .click();
    await page.getByRole("link", { name: "File this VAT return" }).first().click();
    const dialog = page.getByRole("dialog", { name: "File your VAT return" });
    await expect(dialog.locator("#submit-handoff-summary dd")).toHaveCount(2, { timeout: 30_000 });
    await takeScreenshot(page, { path: `${screenshotPath}/${timestamp()}-file-your-vat-return.png` });
    const [form] = await Promise.all([
      page.context().waitForEvent("page", { timeout: 30_000 }),
      dialog.locator("#submit-handoff-go").click(),
    ]);
    addOnPageLogging(form);
    await expect(form).toHaveURL(/\/hmrc\/vat\/submitVat\.html/, { timeout: 30_000 });
    return form;
  });
}

const amountIn = async (form, id) => Number((await form.locator(`#${id}`).inputValue()).replace(/[£,]/g, ""));

test("a diya-gl/5 DIYA-GL book opens from a link, is saved from this browser's copy, opens again and fills the VAT form", async ({
  page,
}) => {
  addOnPageLogging(page);
  await signInOnSubmit(page, { baseUrl, testAuthProvider, testAuthUsername, testAuthPassword }, screenshotPath);

  const { status, body } = await callSubmitApi(page, "diya-gl");
  expect(status, `list response: ${JSON.stringify(body)}`).toBe(200);
  if (body.entitlement.retention !== "resident") {
    await goToBundlesPage(page, screenshotPath);
    await ensureBundleViaCheckout(page, "resident-pro", screenshotPath, { skipPass: true });
    await waitForBundleWebhookActivation(page, "resident-pro", screenshotPath);
  }
  await deleteEveryAccountBook(page);

  try {
    await openBookFromLink(page);

    await goToAccountingPage(page, baseUrl, screenshotPath);
    await putListedBookInAccount(page, BUSINESS_NAME, screenshotPath);
    const saved = await booksInAccount(page);
    expect(saved.map(({ title, provenance }) => [title, provenance.formatVersion])).toEqual([[BUSINESS_NAME, "diya-gl/5"]]);
    await expect(accountingRow(page, BUSINESS_NAME)).toHaveCount(1);

    await openBookFromList(page, BUSINESS_NAME, screenshotPath);
    const form = await sendVatReturnToTheForm(page);
    await expect(form.locator("#netVatDue")).not.toHaveValue("", { timeout: 60_000 });
    await takeScreenshot(form, { path: `${screenshotPath}/${timestamp()}-vat-form-filled.png` });

    const periodEnd = await form.locator("#periodEnd").inputValue();
    const { book, lines } = loadDiyaGlData(SHORT_CODE_BOOK);
    const { hmrc } = await deriveVatReturn(book, lines, { periodEnd });
    expect(hmrc.vatDueSales).toBeGreaterThan(0);
    for (const box of ["vatDueSales", "netVatDue"]) expect(await amountIn(form, box), box).toBeCloseTo(hmrc[box], 2);
  } finally {
    await page.goto(baseUrl);
    await deleteEveryAccountBook(page);
  }
});
