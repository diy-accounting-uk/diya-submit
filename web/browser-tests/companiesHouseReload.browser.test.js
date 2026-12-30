// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/companiesHouseReload.browser.test.js
// A page that is reloaded while its filing is on its way to Companies House: the person fills the
// form again and files, the page says what became of the first filing, and no second token is taken.

import path from "path";
import { test, expect } from "@playwright/test";
import { TEST_COMPANY_DATA } from "@app/http-simulator/scenarios/confirmation-statement.js";
import { registerCompany } from "@app/http-simulator/fixtures/register.js";
import { serveRealSite, SITE_ORIGIN } from "./serveRealSite.js";
import { holdFilings, MOMENTS } from "./filingOnItsWay.js";
import { longSubmission, reachLongReview, sendBoth } from "./companyTaxReturnSteps.js";
import { ACCEPTED_RETURN, PAGE_URL, completeTheAnswersTheBookLeaves, dropBook, openForm } from "./companyTaxReturnForm.js";

const COMPANY = registerCompany("00000001");
const SCREENSHOT_DIR = path.join(process.cwd(), "target/screenshots/filing-reload");
// The moment the forms' pages stand at, inside the register's next accounts period, which ends on
// 30 April of PERIOD_END_YEAR.
const NOW = new Date("2026-12-10T12:00:00Z");
const PERIOD_END_YEAR = 2027;

const PROFILE = {
  companyNumber: COMPANY.number,
  companyName: COMPANY.name,
  companyStatus: "active",
  companyType: "ltd",
  jurisdiction: "england-wales",
  registeredOfficeAddress: { addressLine1: "1 Quay Street", locality: "Bristol", postalCode: "BS1 4DJ", country: "England" },
  accountsNextPeriodStart: `${PERIOD_END_YEAR - 1}-05-01`,
  accountsNextPeriodEnd: `${PERIOD_END_YEAR}-04-30`,
  accountsNextDue: `${PERIOD_END_YEAR + 1}-01-31`,
  accountsLastPeriodStart: `${PERIOD_END_YEAR - 2}-05-01`,
  accountsLastPeriodEnd: `${PERIOD_END_YEAR - 1}-04-30`,
  confirmationStatementNextMadeUpTo: "2026-09-21",
};
const OFFICERS = [
  { name: "TENNANT, Marcus John", officerRole: "director", appointedOn: "2015-01-01", dateOfBirth: { month: 2, year: 1975 } },
];
const PSCS = [
  {
    name: "Eleanor Bramwell",
    nameElements: { title: "Mrs", forename: "Eleanor", surname: "Bramwell" },
    kind: "individual-person-with-significant-control",
    naturesOfControl: ["ownership-of-shares-50-to-75-percent"],
    notifiedOn: "2016-04-06",
    ceasedOn: null,
    dateOfBirth: { month: 1, year: 1970 },
  },
];

const answerApi = (pscs) => (url) => {
  const { pathname } = url;
  if (pathname === "/api/v1/bundle") return { bundles: [{ bundleId: "resident-ltd", allocated: true }], tokensRemaining: 10 };
  if (pathname.endsWith("/officers")) return { officers: OFFICERS };
  if (pathname.endsWith("/persons-with-significant-control")) return { pscs };
  if (pathname.endsWith("/filing-data")) return { statementOfCapital: TEST_COMPANY_DATA[COMPANY.number].statementOfCapital, currencies: 1 };
  if (pathname === "/api/v1/companies-house/search") return { items: [] };
  if (pathname === `/api/v1/companies-house/company/${COMPANY.number}`) return PROFILE;
  return undefined;
};

const fillAll = async (page, values) => {
  for (const [id, value] of Object.entries(values)) await page.locator(`#${id}`).fill(value);
};
const lookUp = async (page) => {
  await page.locator("#companyNumber").fill(COMPANY.number);
  await page.locator("#companyLookupBtn, #companyForm button[type=submit]").first().click();
  await expect(page.locator("#formView")).toBeVisible();
};

// Each form on the shared filing route: its page, its kind, and the shortest answers that reach its review.
const FORMS = [
  {
    pageName: "changeOfficer",
    kind: "officer-change",
    fill: async (page) => {
      await page.getByLabel(/^TENNANT, Marcus John/).check();
      await fillAll(page, { dobDay: "14", dateOfChange: "2026-11-02" });
      await page.locator("#changeName").check();
      await fillAll(page, { newTitle: "Dr", newForename: "Marcus", newOtherForenames: "John", newSurname: "TENNANT-HUGHES" });
    },
  },
  {
    pageName: "changePscDetails",
    kind: "psc-change-details",
    fill: async (page) => {
      await page.getByLabel(/^Eleanor Bramwell/).check();
      await page.getByLabel(/^(How they control the company|Sut maen nhw)/).check();
      await page.locator("#controlSection fieldset input[type=radio]").nth(2).check();
      await fillAll(page, { dateOfChange: "2026-11-01", confirmationDate: "2026-11-03" });
    },
  },
  {
    pageName: "removeOfficer",
    kind: "officer-resignation",
    fill: async (page) => {
      await page.getByLabel(/^TENNANT, Marcus John/).check();
      await fillAll(page, { dobDay: "14", resignationDate: "2026-11-01" });
    },
  },
  {
    pageName: "pscStatements",
    kind: "psc-statement-notification",
    pscs: [],
    fill: async (page) => {
      await page.locator("#action-notify").check();
      await page.locator("#notify-none").check();
      await fillAll(page, { relevantDate: "2026-11-01" });
    },
  },
  {
    pageName: "changeCompanyName",
    kind: "change-of-name",
    fill: async (page) => {
      await fillAll(page, { proposedName: "BRAMWELL TENNANT TRADING LIMITED", meetingDate: "2026-11-20" });
      await page.locator("#noticeGiven").check();
    },
  },
  {
    pageName: "ceasePsc",
    kind: "psc-cessation",
    fill: async (page) => {
      await page.getByLabel(/^Eleanor Bramwell/).check();
      await fillAll(page, { cessationDate: "2026-11-01", confirmationDate: "2026-11-03" });
    },
  },
  {
    pageName: "appointOfficer",
    kind: "officer-appointment",
    fill: async (page) => {
      await fillAll(page, {
        appointmentDate: "2025-11-03",
        officerForename: "Carys",
        officerSurname: "Llewelyn",
        dateOfBirth: "1981-06-23",
        nationality: "Welsh",
        countryOfResidence: "Wales",
        residentialPremise: "16",
        residentialStreet: "Heol y Bont",
        residentialPostTown: "Cardiff",
        residentialPostcode: "CF10 1AA",
        personalCode: "CWMPS832223",
      });
      await page.locator("#residentialCountry").selectOption("GB-WLS");
      for (const id of ["serviceSameAsOffice", "identityVerified", "consentToAct"]) await page.locator(`#${id}`).check();
    },
  },
  {
    pageName: "changeAccountingRefDate",
    kind: "accounting-reference-date",
    fill: (page) => fillAll(page, { newPeriodEnd: `${PERIOD_END_YEAR}-03-31` }),
  },
  {
    pageName: "recordsLocation",
    kind: "sail-address",
    fill: (page) => fillAll(page, { sailPremise: "4", sailStreet: "12 Quay Street", sailPostTown: "Bristol", sailPostcode: "BS1 4DJ" }),
  },
  {
    pageName: "notifyPsc",
    kind: "psc-notification",
    fill: async (page) => {
      await fillAll(page, {
        forename: "Gwenllian",
        surname: "Pryce",
        dateOfBirth: "1978-03-14",
        nationality: "British",
        countryOfResidence: "Wales",
        homePremise: "14",
        homeStreet: "Heol y Bont",
        homePostTown: "Aberystwyth",
        homePostcode: "SY23 1PZ",
        notificationDate: "2026-10-28",
        confirmationDate: "2026-11-04",
      });
      await page.locator("#homeCountry").selectOption("GB-WLS");
      await page
        .getByRole("group", { name: /^(Ownership of shares|Perchnogaeth)/ })
        .first()
        .locator("input[type=radio]")
        .nth(2)
        .check();
    },
  },
  {
    pageName: "allotShares",
    kind: "allotment-of-shares",
    lookUp: async (page) => {
      await page.locator("#companyAuthCode").fill("SIMCS01");
      await lookUp(page);
    },
    fill: async (page) => {
      await fillAll(page, { startDate: "2026-11-02" });
      const row = page.locator("#allotmentRows .allotment-row").first();
      for (const [part, value] of [
        ["class", "Ordinary"],
        ["number", "50"],
        ["nominal", "1"],
        ["paid", "2.5"],
        ["unpaid", "0"],
      ])
        await row.locator(`input[id^="allot-${part}-"], select[id^="allot-${part}-"]`).fill(value);
    },
  },
];

const WORDS = {
  unnamed: "An earlier filing of this is on its way to Companies House. Wait a few minutes, then file again to see its result.",
  pending: "Your earlier filing (submission 00001A) is still with Companies House.",
  accepted: "Companies House accepted your earlier filing (submission 00001A). Nothing more has been sent.",
};
const NOT_FILED = /failed|nothing was filed|was not sent|did not take/i;

async function serveSite(page, apiHandler) {
  await serveRealSite(page, { signedIn: true, apiHandler });
  await page.addInitScript(() => localStorage.setItem("consent.analytics", "declined"));
}

// No text of the page says that a filing failed, which it did not.
async function expectNoFailure(page) {
  await expect(page.locator("#failureDetail")).toHaveCount(0);
  for (const id of ["filingResult", "statusMessagesContainer"]) await expect(page.locator(`#${id}`)).not.toContainText(NOT_FILED);
}

for (const { pageName, kind, fill, pscs = PSCS, lookUp: lookUpCompany = lookUp } of FORMS) {
  const file = async (page) => {
    await lookUpCompany(page);
    await fill(page);
    if (pageName !== "allotShares") await page.locator("#companyAuthCode").fill("SIMCS01");
    await page.locator("#formView button[type=submit]").click();
    await expect(page.locator("#reviewView")).toBeVisible();
    await page.locator("#submitFilingBtn").click();
  };

  for (const moment of Object.keys(MOMENTS)) {
    test(`${pageName}: a reload ${MOMENTS[moment]}, then the same filing again`, async ({ page }) => {
      await page.clock.setFixedTime(NOW);
      await serveSite(page, answerApi(pscs));
      const held = await holdFilings(page, {
        filing: `/api/v1/companies-house/${kind}`,
        status: `/api/v1/companies-house/forms/${kind}/`,
        moment,
      });
      await page.goto(`${SITE_ORIGIN}/companies-house/${pageName}.html`, { waitUntil: "networkidle" });
      await file(page);
      await held.arrived;
      if (moment === "waiting") await expect(page.locator("#filingResult")).toContainText("00001A");
      await page.reload({ waitUntil: "networkidle" });

      await file(page);
      const result = page.locator("#filingResult");
      await expect(result).toContainText(moment === "unnamed" ? WORDS.unnamed : WORDS.pending);
      await expectNoFailure(page);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${pageName}-${moment}.png`) });

      if (moment !== "unnamed") {
        held.decision = { statusCode: "ACCEPT", rejections: [] };
        await page.locator("#startAgainBtn").click();
        await file(page);
        await expect(result).toContainText(WORDS.accepted);
        await expect(page.locator("#submitFilingBtn")).toBeHidden();
      }
      expect(held.tokensTaken).toBe(1);
    });
  }
}

const FIGURES = { fixedAssets: 1000, currentAssets: 500, creditorsWithinOneYear: 200, creditorsAfterOneYear: 0 };
const ACCOUNTS = {
  companyNumber: COMPANY.number,
  companyName: COMPANY.name,
  periodStart: "2025-04-01",
  periodEnd: "2026-03-31",
  balanceSheet: { currentYear: FIGURES },
  smallCompany: {
    balanceSheet: {
      currentYear: {
        fixedAssets: 1000,
        stocks: 0,
        debtors: 300,
        cashAtBank: 200,
        bankLoansOverdrafts: 0,
        tradeCreditors: 200,
        corporationTax: 0,
        taxationSocialSecurity: 0,
        otherCreditors: 0,
        creditorsAfterOneYear: 0,
        provisionsForLiabilities: 0,
      },
    },
    profitAndLoss: { currentYear: { turnover: 9000, profit: 1300 } },
  },
};

// The accounts pages from their preview on: the answers before it are the payload.
async function fileAccounts(page) {
  await page.evaluate((accounts) => {
    // eslint-disable-next-line no-undef -- the page's own view switch, to the view Submit is on
    showView("previewView");
    window.buildAccountsPayload = () => accounts;
  }, ACCOUNTS);
  await page.locator("#companyAuthCode").fill("SIMCS01");
  await page.locator("#submitFilingBtn").click();
}

const STATEMENT_DATA = {
  sicCodes: ["62012"],
  registeredEmailAddress: COMPANY.email,
  paymentPeriodPaid: false,
  statementOfCapital: null,
  shareholdings: [],
  officers: [{ role: "director", type: "person", forename: "Marcus", surname: "Tennant", dob: "1975-02-14" }],
};

async function fileStatement(page) {
  await page.locator("#companyNumber").fill(COMPANY.number);
  await page.locator("#companyLookupBtn").click();
  await page.locator("#companyAuthCode").fill("SIMCS01");
  await page.locator("#authSubmitBtn").click();
  await page.locator("#lawfulPurposeStatement").check();
  await page.locator("#stateConfirmation").check();
  await page.locator("#directorOtherForenames-0").fill("John");
  await page.locator("#directorPersonalCode-0").fill("CWMPS832223");
  await page.locator("#previewBtn").click();
  await expect(page.locator("#previewView")).toBeVisible();
  await page.locator("#submitFilingBtn").click();
}

for (const { pageName, filing, file, answers } of [
  { pageName: "fileMicroEntityAccounts", filing: "accounts", file: fileAccounts, answers: answerApi(PSCS) },
  { pageName: "fileSmallCompanyAccounts", filing: "accounts", file: fileAccounts, answers: answerApi(PSCS) },
  {
    pageName: "fileConfirmationStatement",
    filing: "confirmation-statement",
    file: fileStatement,
    answers: (url) => {
      if (url.pathname.endsWith("/filing-data")) return STATEMENT_DATA;
      if (url.pathname.endsWith("/render")) return { confirmationStatementXml: "<ConfirmationStatement/>" };
      if (url.pathname === "/api/v1/billing/activity-checkout") return { allowed: true };
      return answerApi(PSCS)(url);
    },
  },
]) {
  for (const moment of Object.keys(MOMENTS)) {
    test(`${pageName}: a reload ${MOMENTS[moment]}, then the same filing again`, async ({ page }) => {
      await page.clock.setFixedTime(NOW);
      const checkouts = [];
      await serveSite(page, (url, request) => {
        if (url.pathname === "/api/v1/billing/activity-checkout" && !JSON.parse(request.postData()).check) checkouts.push(url.pathname);
        return answers(url);
      });
      const held = await holdFilings(page, {
        filing: `/api/v1/companies-house/${filing}`,
        status: `/api/v1/companies-house/${filing}/`,
        moment,
      });
      await page.goto(`${SITE_ORIGIN}/companies-house/${pageName}.html`, { waitUntil: "networkidle" });
      await file(page);
      await held.arrived;
      if (moment === "waiting") await expect(page.locator("#filingResult")).toContainText("00001A");
      await page.reload({ waitUntil: "networkidle" });

      await file(page);
      const panel = page.locator("#heldFiling");
      await expect(panel).toContainText(moment === "unnamed" ? WORDS.unnamed : WORDS.pending);
      await expectNoFailure(page);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${pageName}-${moment}.png`) });

      if (moment !== "unnamed") {
        // Once the page says that the filing was accepted, it offers no press that files it twice.
        held.decision = { statusCode: "ACCEPT", rejections: [] };
        await page.locator("#submitFilingBtn").click();
        await expect(panel).toContainText(WORDS.accepted);
        await expect(page.locator("#submitFilingBtn")).toBeHidden();
        await expect(page.getByText("will be charged")).toBeHidden();
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${pageName}-${moment}-accepted.png`) });
      }
      expect(held.tokensTaken).toBe(1);
      expect(checkouts).toEqual([]);
    });
  }
}

test.describe("fileCompanyTaxReturn", () => {
  async function send(page, { both }) {
    await dropBook(page);
    await completeTheAnswersTheBookLeaves(page);
    if (both) await page.locator("#sendToBoth").check();
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    if (both) await page.locator("#companyAuthCode").fill("SIMCS01");
    await page.locator("#gatewayUserId").fill("gateway-user");
    await page.locator("#gatewayPassword").fill("gateway-password");
    await page.locator("#submitReturnBtn").click();
  }
  async function openAgain(page) {
    await page.goto(PAGE_URL, { waitUntil: "domcontentloaded" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator("#companyNumber").fill("00000007");
    await page.locator("#companyLookupBtn").click();
    await expect(page.locator("#formView")).toBeVisible();
  }
  const accepted = () => ({
    requests: [],
    status: 200,
    body: { correlationId: ACCEPTED_RETURN.correlationId, irmark: ACCEPTED_RETURN.irmark, pollIntervalSeconds: 0 },
    pollBody: ACCEPTED_RETURN,
  });
  const holdAccounts = (page, moment, accounts = { comparison: "same" }) =>
    holdFilings(page, { filing: "/api/v1/companies-house/accounts", status: "/api/v1/companies-house/accounts/", moment, accounts });

  for (const moment of ["unnamed", "named"]) {
    test(`the accounts of a joint filing: a reload ${MOMENTS[moment]}, then the same filing again`, async ({ page }) => {
      const submission = accepted();
      await openForm(page, [], submission);
      const held = await holdAccounts(page, moment);
      await send(page, { both: true });
      await held.arrived;

      await openAgain(page);
      await send(page, { both: true });
      const panel = page.locator("#heldFiling");
      await expect(panel).toContainText(moment === "unnamed" ? WORDS.unnamed : WORDS.pending);
      await expect(page.locator("#failureDetail")).toHaveCount(0);
      expect(submission.requests).toEqual([]);

      if (moment === "named") {
        // The accounts are filed, so the next press sends the return alone.
        held.decision = { statusCode: "ACCEPT", rejections: [] };
        await page.locator("#submitReturnBtn").click();
        await expect(panel).toContainText(WORDS.accepted);
        await expect(page.locator("#submitReturnBtn")).toHaveText("Submit to HMRC");
        await expect(page.locator("#submitReturnBtn")).toBeVisible();
        await expect(page.locator("#sendStepOrder")).toContainText("Companies House accepted the accounts.");
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, "fileCompanyTaxReturn-accounts-accepted.png") });
        await page.locator("#submitReturnBtn").click();
        await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return", { timeout: 30_000 });
        expect(submission.requests).toHaveLength(1);
      }
      expect(held.tokensTaken).toBe(1);
    });
  }

  // Refuses every send of the accounts, as the server does once Companies House has accepted them.
  async function refuseAcceptedAccounts(page, accounts = { comparison: "same" }) {
    const accountsSent = [];
    await page.route(
      (url) => url.pathname === "/api/v1/companies-house/accounts",
      (route) => {
        accountsSent.push(JSON.parse(route.request().postData()));
        return route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            code: "COMPANIES_HOUSE_FILING_ACCEPTED",
            sentAt: "2026-10-01T09:05:00.000Z",
            receiptId: "2026-10-01T09:00:00.000Z-00001A",
            message: "The server's own English",
            accounts: Array.isArray(accounts) ? accounts[Math.min(accountsSent.length, accounts.length) - 1] : accounts,
          }),
        });
      },
    );
    return accountsSent;
  }

  async function expectAccountsAcceptedBefore(page, buttonText) {
    const panel = page.locator("#heldFiling");
    await expect(panel.locator(".outcome__title")).toHaveText(
      "You sent this filing on 1 October 2026 (submission 00001A), and Companies House accepted it. Nothing more has been sent.",
    );
    await expect(panel.locator("a")).toHaveAttribute(
      "href",
      "../hmrc/receipt/receipts.html?receipt=2026-10-01T09%3A00%3A00.000Z-00001A.json",
    );
    await expect(page.locator("#refileBtn")).toHaveCount(0);
    await expect(page.locator("#sendStepOrder")).toContainText("Companies House accepted the accounts.");
    await expect(page.locator("#companyAuthCodeGroup")).toBeHidden();
    await expect(page.locator("#submitReturnBtn")).toBeVisible();
    await expect(page.locator("#submitReturnBtn")).toHaveText(buttonText);
    await expect(page.locator("#failureDetail")).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("The server's own English");
  }

  // After a reload the person declares again on the form and previews again, before the page sends anything.
  async function declareAgainAndSend(page) {
    await page.locator("#backToFormBtn").click();
    await page.locator("#declarationAccepted").check();
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    await expect(page.locator("#sendStepOrder")).toContainText("Companies House accepted the accounts.");
    await expect(page.locator("#companyAuthCodeGroup")).toBeHidden();
    await sendBoth(page);
  }

  test("accounts that Companies House accepted before: the return goes alone and once, after a reload too", async ({ page }) => {
    const submission = accepted();
    await openForm(page, [], submission);
    const accountsSent = await refuseAcceptedAccounts(page);
    await send(page, { both: true });
    await expectAccountsAcceptedBefore(page, "Submit to HMRC");
    expect(submission.requests).toEqual([]);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "fileCompanyTaxReturn-accounts-accepted-before.png") });

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
    await expectAccountsAcceptedBefore(page, "Submit to HMRC");
    await declareAgainAndSend(page);
    await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return", { timeout: 30_000 });
    await expect(page.locator("#companiesHouseOutcome")).toContainText("Companies House accepted the accounts");
    expect(accountsSent).toHaveLength(1);
    expect(submission.requests).toHaveLength(1);
  });

  test("accounts that Companies House accepted before: the two returns of a long period go, each once, after a reload too", async ({
    page,
  }) => {
    const submission = longSubmission();
    await reachLongReview(page, submission);
    const accountsSent = await refuseAcceptedAccounts(page);
    await page.locator("#backToFormBtn").click();
    await page.locator("#sendToBoth").check();
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    await page.locator("#companyAuthCode").fill("SIMCS01");
    await sendBoth(page);
    const bothReturns = "Submit return 1 of 2, then return 2 of 2";
    await expectAccountsAcceptedBefore(page, bothReturns);
    expect(submission.requests).toEqual([]);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
    await expectAccountsAcceptedBefore(page, bothReturns);
    await declareAgainAndSend(page);
    await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return 2 of 2", { timeout: 30_000 });
    expect(accountsSent).toHaveLength(1);
    expect(submission.requests.map(({ longPeriod }) => longPeriod.part)).toEqual([1, 2]);
  });

  const DIFFERENT = {
    comparison: "different",
    figures: [
      { line: "turnover", year: "this", filed: 220000, sent: 221500 },
      { line: "profitAndLossAccount", year: "last", filed: null, sent: -350 },
    ],
    hasOtherDifferences: true,
  };
  const TICK = "I want HMRC to have the accounts on this page";

  for (const [what, accounts, words] of [
    [
      "differ",
      DIFFERENT,
      [
        "The accounts on this page are not the same as those that Companies House has.",
        "Turnover, this year: £220,000 at Companies House, £221,500 on this page",
        "Profit and loss account, last year: not stated at Companies House, -£350 on this page",
        "Other details or wording of the accounts differ too.",
      ],
    ],
    [
      "cannot be compared",
      { comparison: "unreadable" },
      ["Submit cannot tell whether the accounts on this page are the same as those that Companies House has"],
    ],
    [
      "differ in words alone",
      { comparison: "different", figures: [], hasOtherDifferences: true },
      ["The figures are the same. Other details or the wording differ, such as a name, a date or a note."],
    ],
  ]) {
    test(`accounts accepted before that ${what}: the return waits for the tick, which stands over a reload`, async ({ page }) => {
      const submission = accepted();
      await openForm(page, [], submission);
      const accountsSent = await refuseAcceptedAccounts(page, accounts);
      await send(page, { both: true });
      const panel = page.locator("#heldFiling");
      const tick = page.getByRole("checkbox", { name: TICK });
      await expectAccountsAcceptedBefore(page, "Submit to HMRC");
      for (const text of words) await expect(panel).toContainText(text);
      await expect(tick).not.toBeChecked();
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `fileCompanyTaxReturn-accounts-${accounts.comparison}.png`) });

      await page.locator("#submitReturnBtn").click();
      await expect(page.locator("#statusMessagesContainer")).toContainText("Tick that you want HMRC to have the accounts on this page");
      await expect(tick).toBeFocused();
      expect(submission.requests).toEqual([]);

      await tick.check();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
      await expect(tick).toBeChecked();
      for (const text of words) await expect(panel).toContainText(text);
      await declareAgainAndSend(page);
      await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return", { timeout: 30_000 });
      expect(accountsSent).toHaveLength(1);
      expect(submission.requests).toHaveLength(1);
    });
  }

  for (const [what, accounts, words] of [
    ["differ", DIFFERENT, "Turnover, this year: £220,000 at Companies House, £221,500 on this page"],
    ["cannot be compared", { comparison: "unreadable" }, "Submit cannot tell whether the accounts on this page are the same"],
  ]) {
    test(`accounts accepted during the wait that ${what}: the return waits for the tick, which stands over a new review and a reload`, async ({
      page,
    }) => {
      const submission = accepted();
      await openForm(page, [], submission);
      const held = await holdAccounts(page, "named", accounts);
      await send(page, { both: true });
      await held.arrived;
      await openAgain(page);
      held.decision = { statusCode: "ACCEPT", rejections: [], receiptId: "2026-10-01T09:00:00.000Z-00001A" };
      await send(page, { both: true });
      const panel = page.locator("#heldFiling");
      const tick = page.getByRole("checkbox", { name: TICK });
      const expectComparison = async () => {
        await expect(panel).toContainText(WORDS.accepted);
        await expect(panel).toContainText(words);
        await expect(tick).toHaveCount(1);
      };
      await expectComparison();
      await expect(tick).not.toBeChecked();
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `fileCompanyTaxReturn-accounts-wait-${accounts.comparison}.png`) });

      await page.locator("#submitReturnBtn").click();
      await expect(page.locator("#statusMessagesContainer")).toContainText("Tick that you want HMRC to have the accounts on this page");
      expect(submission.requests).toEqual([]);

      await tick.check();
      await page.locator("#backToFormBtn").click();
      await page.locator("#previewBtn").click();
      await expect(page.locator("#previewView")).toBeVisible();
      await expectComparison();
      await expect(tick).toBeChecked();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.locator("#previewView")).toBeVisible({ timeout: 30_000 });
      await expectComparison();
      await expect(tick).toBeChecked();
      await declareAgainAndSend(page);
      await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return", { timeout: 30_000 });
      expect(held.tokensTaken).toBe(1);
      expect(submission.requests).toHaveLength(1);
    });
  }

  test("accounts accepted before that differ: the person changes them, and the same accounts then need no tick", async ({ page }) => {
    const submission = accepted();
    await openForm(page, [], submission);
    const accountsSent = await refuseAcceptedAccounts(page, [DIFFERENT, { comparison: "same" }]);
    await send(page, { both: true });
    const tick = page.getByRole("checkbox", { name: TICK });
    await tick.check();
    await expect(page.locator("#averageEmployees")).toBeDisabled();
    await tick.uncheck();
    await expect(page.locator("#averageEmployees")).toBeEnabled();
    expect(await page.evaluate(() => sessionStorage.getItem("jointFiling"))).toBeNull();

    await page.locator("#backToFormBtn").click();
    await page.locator("#averageEmployees").fill("7");
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    await expect(page.locator("#heldFiling")).toBeHidden();
    await expect(page.locator("#submitReturnBtn")).toHaveText("Send to Companies House, then HMRC");
    await page.locator("#companyAuthCode").fill("SIMCS01");
    await sendBoth(page);
    await expectAccountsAcceptedBefore(page, "Submit to HMRC");
    await expect(tick).toHaveCount(0);
    expect(accountsSent.map(({ averageEmployees }) => averageEmployees).at(-1)).toBe(7);
    await sendBoth(page);
    await expect(page.locator("#returnResult")).toContainText("HMRC accepted the Company Tax Return", { timeout: 30_000 });
    expect(submission.requests).toHaveLength(1);
  });

  test("the differences read in Welsh for a Welsh choice", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("siteLanguage", "cy"));
    await openForm(page, [], accepted(), { pageUrl: PAGE_URL.replace("/companies-house/", "/cy/companies-house/") });
    await refuseAcceptedAccounts(page, DIFFERENT);
    await send(page, { both: true });
    const panel = page.locator("#heldFiling");
    await expect(panel).toContainText("Nid yw’r cyfrifon ar y dudalen hon yr un fath â’r rhai sydd gan Dŷ’r Cwmnïau.");
    await expect(panel.locator("li").first()).toContainText("eleni: £220,000 yn Nhŷ’r Cwmnïau, £221,500 ar y dudalen hon");
    await expect(page.getByRole("checkbox", { name: "Rwyf am i CThEF gael y cyfrifon ar y dudalen hon" })).toBeVisible();
  });

  test("accounts and a return that were both accepted before: the page says so of each, and nothing is filed", async ({ page }) => {
    const submission = {
      requests: [],
      status: 409,
      body: { message: "Already with HMRC", code: "CT_RETURN_IN_PROGRESS", reference: "OLD" },
    };
    await openForm(page, [], submission);
    const accountsSent = await refuseAcceptedAccounts(page);
    await send(page, { both: true });
    await expectAccountsAcceptedBefore(page, "Submit to HMRC");
    await sendBoth(page);
    await expect(page.locator("#failureDetail")).toContainText(
      "Submit sent a Company Tax Return for this company and period before, and HMRC has it or may have it. Nothing more has been sent.",
      { timeout: 30_000 },
    );
    await expect(page.locator("main")).not.toContainText(/Nothing was filed|HMRC does not have/i);
    expect(accountsSent).toHaveLength(1);
    expect(submission.requests).toHaveLength(1);
  });

  test("the accounts of a joint filing: after a rejected earlier filing the review has one button that files", async ({ page }) => {
    await openForm(page, [], accepted());
    const held = await holdAccounts(page, "named");
    await send(page, { both: true });
    await held.arrived;
    await openAgain(page);
    held.decision = { statusCode: "REJECT", rejections: [{ rejectCode: "9999", description: "The made up date is wrong" }] };
    await send(page, { both: true });
    const panel = page.locator("#heldFiling");
    const own = page.locator("#submitReturnBtn");
    const fileAgain = page.locator("#refileBtn");
    await expect(panel).toContainText("Companies House rejected your earlier filing (submission 00001A). You can file again now.");
    await expect(fileAgain).toBeVisible();
    await expect(own).toBeHidden();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, "fileCompanyTaxReturn-accounts-rejected.png") });

    // A new review is of new answers, so it starts with the page's own button.
    await page.locator("#backToFormBtn").click();
    await page.locator("#previewBtn").click();
    await expect(page.locator("#previewView")).toBeVisible();
    await expect(panel).toBeHidden();
    await expect(own).toBeVisible();

    held.isLocked = true;
    held.decision = { statusCode: "REJECT", rejections: [] };
    await page.locator("#companyAuthCode").fill("SIMCS01");
    await page.locator("#gatewayUserId").fill("gateway-user");
    await page.locator("#gatewayPassword").fill("gateway-password");
    await own.click();
    await expect(own).toBeHidden();
    const presses = held.presses;
    await fileAgain.click();
    await expect.poll(() => held.tokensTaken).toBe(2);
    expect(held.presses).toBe(presses + 1);
    await expect(fileAgain).toHaveCount(0);
  });

  test("the accounts of a joint filing: a reload during the wait shows where they stand and sends nothing", async ({ page }) => {
    const submission = accepted();
    await openForm(page, [], submission);
    const held = await holdAccounts(page, "waiting");
    await send(page, { both: true });
    await held.arrived;
    await expect(page.locator("#companiesHouseOutcome")).toContainText("00001A");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator("#companiesHouseOutcome")).toContainText(
      "Companies House has not settled the accounts yet. Submission 00001A",
      {
        timeout: 30_000,
      },
    );
    await expect(page.locator("#failureDetail")).toHaveCount(0);
    expect(held.presses).toBe(1);
    expect(submission.requests).toEqual([]);
  });

  for (const [when, isAnswered] of [
    [MOMENTS.named, false],
    [MOMENTS.waiting, true],
  ]) {
    test(`the return to HMRC: a reload ${when}, then the same return again`, async ({ page }) => {
      await openForm(page, [], { requests: [], pollBody: { statusCode: "PENDING", correlationId: "NEW", pollIntervalSeconds: 30 } });
      let presses = 0;
      let arrive;
      const arrived = new Promise((resolve) => (arrive = resolve));
      const reference = isAnswered ? "NEW" : "a-request-id";
      await page.route(
        (url) => url.pathname === "/api/v1/hmrc/ct/return",
        async (route) => {
          presses += 1;
          const answer = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
          if (presses > 1) return answer(409, { message: "Already with HMRC", code: "CT_RETURN_IN_PROGRESS", reference });
          if (isAnswered) await answer(201, { correlationId: "NEW", pollIntervalSeconds: 1 });
          return arrive();
        },
      );
      await send(page, { both: false });
      await arrived;
      if (isAnswered) await expect(page.locator("#returnWait")).toContainText("Do not send it again.", { timeout: 30_000 });

      await openAgain(page);
      await send(page, { both: false });
      const words =
        "Submit sent a Company Tax Return for this company and period before, and HMRC has it or may have it. Nothing more has been sent.";
      await expect(page.locator("#statusMessagesContainer")).toContainText(words, { timeout: 30_000 });
      await expect(page.locator("#failureDetail")).toContainText(words);
      await expect(page.locator("main")).not.toContainText(/Nothing was filed|HMRC does not have/i);
      await page.screenshot({ path: path.join(SCREENSHOT_DIR, `fileCompanyTaxReturn-hmrc-${isAnswered ? "waiting" : "named"}.png`) });
      expect(presses).toBe(2);
    });
  }
});
