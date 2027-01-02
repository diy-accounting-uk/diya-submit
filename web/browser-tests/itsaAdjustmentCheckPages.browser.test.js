// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/itsaAdjustmentCheckPages.browser.test.js
// The check page before the send, on the UK property year-end adjustments and the tax liability adjustments: what it
// shows, the way back, a refused send, two presses, the way to HMRC's sign-in, and its reading in Welsh and by axe.

import { test, expect } from "@playwright/test";
import path from "path";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";
import { fileFromCheckPage, fillFromLandlordBook, openSignedInPage } from "./ukPropertyBooks.js";
import { finishSignIn } from "./hmrcSignInReturn.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const AXE_PATH = path.join(process.cwd(), "node_modules/axe-core/axe.min.js");
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const WIDTHS = [1440, 390, 320];

const BSAS_API = "/api/v1/hmrc/itsa/bsas";
const LIABILITY_API = "/api/v1/hmrc/itsa/tax-liability-adjustments";
const CALCULATION_API = "/api/v1/hmrc/itsa/calculation";
const CALCULATIONS_API = "/api/v1/hmrc/itsa/calculations";
const TRIGGER_API = "/api/v1/hmrc/itsa/calculation/trigger";
const REFUSED = {
  status: 400,
  body: { message: "refused", error: { hmrcResponseCode: 400, responseBody: { code: "RULE_X", message: "HMRC says no" } } },
};

const ENDS_WITH_UPDATE =
  "A quarterly update or an annual submission that you send after a year-end adjustment cancels the adjustment. Send those first. If you send one later, request the summary and send the adjustment again.";

const UK_ANSWERS = {
  "/api/v1/hmrc/itsa/obligations": { obligations: [] },
  [`${BSAS_API}/trigger`]: { calculationId: "717f3a7a-db8e-11e9-8a34-2a2ae2dbcce4" },
  [`${BSAS_API}/uk-property`]: {
    adjustableSummaryCalculation: { income: { totalRentsReceived: 5000 }, expenses: { repairsAndMaintenance: 250 }, netProfit: 4750 },
  },
};

async function reachUkForm(page) {
  await page.locator("#nino").fill("QQ123456C");
  await page.locator("#businessId").fill("XPIS12345678901");
  await page.locator("#taxYear").selectOption("2025-26");
  await page.locator("#accountingPeriodStartDate").fill("2025-04-06");
  await page.locator("#accountingPeriodEndDate").fill("2026-04-05");
  await page.locator("#triggerBtn").click();
  await expect(page.locator("#summaryContainer")).toBeVisible({ timeout: 20_000 });
}

async function fillUkForm(page) {
  const journals = [
    { field: "income.periodAmount", amount: 100.5, side: "C" },
    { field: "expenses.repairsAndMaintenance", amount: 40, side: "C" },
  ];
  await fillFromLandlordBook(page, { journals, day: "2026-04-05" });
}

async function reachLiabilityForm(page) {
  await page.locator("#nino").fill("QQ123456C");
  await page.locator("#taxYear").selectOption("2024-25");
  await page.locator("#loadBtn").click();
  await expect(page.locator("#adjustmentsEditForm")).toBeVisible({ timeout: 20_000 });
}

async function fillLiabilityForm(page) {
  await page.locator("#incomeTax").fill("600");
  await page.locator("#class4").fill("193.54");
}

const PAGES = [
  {
    file: "ukPropertyAdjustments.html",
    api: `${BSAS_API}/uk-property/adjust`,
    answers: UK_ANSWERS,
    opener: "#submitAdjustmentBtn",
    form: "#summaryContainer",
    result: "#adjustmentResults",
    reach: reachUkForm,
    fill: fillUkForm,
    heading: "Check your year-end adjustment",
    welshHeading: "Gwiriwch eich addasiad diwedd blwyddyn",
    details: ["UK property year-end summary, adjusted", "6 April 2025 to 5 April 2026", "QQ123456C", "XPIS12345678901"],
    rows: [
      [/^Total rents received, change/, "The year's journals in your DIYA-GL book", "£100.50"],
      [/^Repairs and maintenance, change/, "The year's journals in your DIYA-GL book", "-£40.00"],
    ],
    body: { income: { totalRentsReceived: 100.5 }, expenses: { repairsAndMaintenance: -40 }, zeroAdjustments: false },
  },
  {
    file: "taxLiabilityAdjustments.html",
    api: LIABILITY_API,
    answers: {},
    opener: "#saveBtn",
    form: "#adjustmentsEditForm",
    result: "#adjustmentsResults",
    reach: reachLiabilityForm,
    fill: fillLiabilityForm,
    heading: "Check your tax liability adjustments",
    welshHeading: "Gwiriwch eich addasiadau i’r rhwymedigaeth dreth",
    details: ["Carry-back of losses to an earlier year", "6 April 2024 to 5 April 2025", "QQ123456C"],
    rows: [
      [/^Income Tax decrease/, /^A claim Change/, "£600.00"],
      [/^Class 4 National Insurance decrease/, /^A claim Change/, "£193.54"],
    ],
    body: { carryBackLossesDecrease: { incomeTax: 600, class4: 193.54 } },
  },
];

const formValues = (page, form) =>
  page.locator(`${form} input[id]:not([type=file])`).evaluateAll((fields) => fields.map((field) => [field.id, field.value]));

for (const { file, api, answers, opener, form, result, reach, fill, heading, welshHeading, details, rows, body } of PAGES) {
  test.describe(`The check page of ${file}`, () => {
    // The page's own GET answers from the same path as its save, so only the writes to that path count.
    async function openFilled(page, answer = {}) {
      const sent = await openSignedInPage(page, file, { answers: { ...answers, [api]: answer } });
      await reach(page);
      await fill(page);
      return () => sent.filter((write) => write.path === api);
    }

    test("shows what is filed, each figure with where it came from, and sends nothing yet", async ({ page }) => {
      const writes = await openFilled(page);
      await page.locator(opener).click();

      await expect(page.locator("#itsaCheckHeading")).toHaveText(heading);
      await expect(page.locator("#itsaCheckHeading")).toBeFocused();
      await expect(page.locator(form)).toBeHidden();
      for (const detail of details) await expect(page.locator("#checkPage")).toContainText(detail);
      const table = page.locator("#checkPage tbody tr");
      await expect(table).toHaveCount(rows.length);
      for (const [index, [label, source, amount]] of rows.entries()) {
        await expect(table.nth(index).locator("th")).toHaveText(label);
        await expect(table.nth(index).locator("td").first()).toHaveText(source);
        await expect(table.nth(index).locator("td").last()).toHaveText(amount);
      }
      expect(await page.locator("#checkPage").innerText()).not.toMatch(/undefined|NaN|null|\[object/);
      expect(writes()).toEqual([]);
    });

    test("files what it showed, once the person confirms, and two presses send one filing", async ({ page }) => {
      const writes = await openFilled(page);
      await page.locator(opener).click();
      await page.locator("#itsaCheckFileBtn").click();
      await expect(page.locator(".error-summary")).toContainText("Tick the box to confirm before you file");
      expect(writes()).toEqual([]);

      await page.locator("#itsaCheckConfirmation").check();
      await page.locator("#itsaCheckFileBtn").dblclick();
      await expect(page.locator(`${result} .filing-result`)).toBeVisible();
      await expect(page.locator("#checkPage")).toBeHidden();
      await expect(page.locator(form)).toBeHidden();
      expect(writes()).toHaveLength(1);
      expect(writes()[0].body).toMatchObject(body);
    });

    test("the way back keeps every figure and the focus", async ({ page }) => {
      await openFilled(page);
      const before = await formValues(page, form);
      await page.locator(opener).click();
      await page.locator("#itsaCheckBackBtn").click();
      await expect(page.locator(form)).toBeVisible();
      await expect(page.locator(opener)).toBeFocused();
      expect(await formValues(page, form)).toEqual(before);
    });

    test("a refused send says so and leaves the check page ready to send again", async ({ page }) => {
      let refuse = false;
      const writes = await openFilled(page, () => (refuse ? REFUSED : { status: 200, body: {} }));
      refuse = true;
      await page.locator(opener).click();
      await fileFromCheckPage(page);
      await expect(page.locator(".failure-detail")).toContainText("HMRC says no");
      await expect(page.locator("#itsaCheckFileBtn")).toBeEnabled();

      refuse = false;
      await page.locator("#itsaCheckFileBtn").click();
      await expect(page.locator(`${result} .filing-result`)).toBeVisible();
      expect(writes()).toHaveLength(2);
    });

    test("when it is not known whether HMRC has the figures, the check page does not say that they are not sent", async ({ page }) => {
      let noAnswer = false;
      await openFilled(page, () => (noAnswer ? { status: 504, body: { message: "No answer" } } : { status: 200, body: {} }));
      noAnswer = true;
      await page.locator(opener).click();
      await expect(page.locator("#checkPage")).toContainText("These figures are not sent yet.");
      await fileFromCheckPage(page);
      await expect(page.locator(".failure-detail")).toContainText("Submit does not know yet whether HMRC has this.");
      await expect(page.locator("#itsaCheckFileBtn")).toBeEnabled();
      await expect(page.locator("#checkPage")).not.toContainText("not sent yet");
    });

    test("with no grant for HMRC the File button goes to HMRC's sign-in, and takes no second press on the way", async ({ page }) => {
      const writes = await openFilled(page);
      await page.route("**/hmrc-sign-in", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<h1>HMRC</h1>" }));
      await page.evaluate(() => {
        sessionStorage.removeItem("hmrcGrantId");
        window.authUrlBuilder.buildHmrcAuthUrl = () => {
          sessionStorage.setItem("signIns", String(Number(sessionStorage.getItem("signIns") ?? 0) + 1));
          return Promise.resolve(`${location.origin}/hmrc-sign-in`);
        };
      });
      await page.locator(opener).click();
      await page.locator("#itsaCheckConfirmation").check();
      await page.evaluate(() => {
        const button = document.getElementById("itsaCheckFileBtn");
        button.click();
        button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await expect(page.locator("h1")).toHaveText("HMRC");
      expect(await page.evaluate(() => sessionStorage.getItem("signIns"))).toBe("1");
      expect(writes()).toEqual([]);
    });

    test("reads in Welsh", async ({ page }) => {
      await openSignedInPage(page, `../../cy/hmrc/itsa/${file}`, { answers: { ...answers, [api]: {} } });
      await reach(page);
      await fill(page);
      await page.locator(opener).click();
      await expect(page.locator("#itsaCheckHeading")).toHaveText(welshHeading);
      const text = await page.locator("#checkPage").innerText();
      expect(text).not.toMatch(/\b(the|your|these|want|send|from|claim|check)\b/i);
    });

    for (const width of WIDTHS) {
      for (const [language, root] of [
        ["en", ""],
        ["cy", "../../cy/hmrc/itsa/"],
      ]) {
        test(`has no axe violation and no sideways scroll at ${width} in ${language}, light and dark`, async ({ page }) => {
          await page.setViewportSize({ width, height: 900 });
          await openSignedInPage(page, `${root}${file}`, { answers: { ...answers, [api]: {} } });
          await reach(page);
          await fill(page);
          await page.locator(opener).click();
          await expect(page.locator("#itsaCheckHeading")).toHaveText(language === "cy" ? welshHeading : heading);
          await page.addScriptTag({ path: AXE_PATH });
          for (const colorScheme of ["light", "dark"]) {
            await page.emulateMedia({ colorScheme });
            await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {}))));
            const violations = await page.evaluate(
              async (tags) => (await window.axe.run(document, { runOnly: { type: "tag", values: tags } })).violations,
              WCAG_TAGS,
            );
            const found = violations.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target).join(", ")}`);
            expect(found, colorScheme).toEqual([]);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
            const name = `${file.replace(".html", "")}-${width}-${language}-${colorScheme}.png`;
            await page.screenshot({ path: `target/itsa-adjustment-check/${name}`, fullPage: true });
          }
        });
      }
    }
  });
}

// Takes each write to the path and answers none, as a request to HMRC that is still on its way.
async function holdWrites(page, api) {
  const held = [];
  await page.route(
    (url) => url.pathname === api,
    (route) => {
      if (route.request().method() === "GET") return route.fallback();
      held.push(route.request().postDataJSON());
    },
  );
  return held;
}

const OUTCOME_NOT_KNOWN = "Submit does not know yet whether HMRC has this.";

test.describe("The check page of ukPropertyAdjustments.html, beyond the figures", () => {
  test("names the book behind the changes and says what a later update does to an adjustment", async ({ page }) => {
    await openSignedInPage(page, "ukPropertyAdjustments.html", { answers: UK_ANSWERS });
    await reachUkForm(page);
    await fillUkForm(page);
    await page.locator("#submitAdjustmentBtn").click();
    await expect(page.locator("#checkPage .vat-source")).toContainText("landlord.json");
    await expect(page.locator("#checkPage")).toContainText(ENDS_WITH_UPDATE);
  });

  test("the File button sends once, and a reload while it is on its way sends nothing again", async ({ page }) => {
    await openSignedInPage(page, "ukPropertyAdjustments.html", { answers: UK_ANSWERS });
    const held = await holdWrites(page, `${BSAS_API}/uk-property/adjust`);
    await reachUkForm(page);
    await fillUkForm(page);
    await page.locator("#submitAdjustmentBtn").click();
    await page.locator("#itsaCheckConfirmation").check();
    await page.locator("#itsaCheckFileBtn").dblclick();
    await expect.poll(() => held.length).toBe(1);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#statusMessagesContainer")).toContainText(OUTCOME_NOT_KNOWN);
    await expect(page.locator("#checkPage")).toBeHidden();
    expect(held).toHaveLength(1);
  });

  test("Nothing to adjust confirms HMRC's summary with no figure, and names no book even when one is loaded", async ({ page }) => {
    const adjust = `${BSAS_API}/uk-property/adjust`;
    const sent = await openSignedInPage(page, "ukPropertyAdjustments.html", { answers: { ...UK_ANSWERS, [adjust]: {} } });
    await reachUkForm(page);
    await fillUkForm(page);
    await page.locator("#zeroAdjustmentsBtn").click();

    await expect(page.locator("#checkPage")).toContainText("UK property year-end summary, confirmed with no adjustments");
    await expect(page.locator("#checkPage table")).toHaveCount(0);
    await expect(page.locator("#checkPage .vat-source")).toHaveCount(0);
    await expect(page.locator("label[for=itsaCheckConfirmation]")).toHaveText(
      "HMRC's summary matches my records, and I want to confirm it with no adjustment.",
    );
    await page.locator("#itsaCheckBackBtn").click();
    await expect(page.locator("#zeroAdjustmentsBtn")).toBeFocused();

    await page.locator("#zeroAdjustmentsBtn").click();
    await fileFromCheckPage(page);
    await expect(page.locator("#adjustmentResults .filing-result")).toBeVisible();
    const { zeroAdjustments, income, expenses } = sent.at(-1).body;
    expect({ zeroAdjustments, income, expenses }).toEqual({ zeroAdjustments: true, income: undefined, expenses: undefined });
  });
});

test.describe("ukPropertyAdjustments.html and HMRC's sign-in", () => {
  const ADJUST = `${BSAS_API}/uk-property/adjust`;
  const GRANT = { hmrcGrantId: "11111111-2222-4333-8444-555555555555", hmrcTokenScope: "write:self-assessment read:self-assessment" };

  // The File button takes the person to HMRC's sign-in, with the grant gone as when it has expired.
  async function leaveForSignIn(page, answer = {}) {
    const sent = await openSignedInPage(page, "ukPropertyAdjustments.html", { answers: { ...UK_ANSWERS, [ADJUST]: answer }, grant: false });
    await page.route("**/hmrc-sign-in", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<h1>HMRC</h1>" }));
    await page.evaluate((grant) => Object.entries(grant).forEach(([key, value]) => sessionStorage.setItem(key, value)), GRANT);
    await reachUkForm(page);
    await fillUkForm(page);
    await page.evaluate(() => {
      sessionStorage.removeItem("hmrcGrantId");
      window.authUrlBuilder.buildHmrcAuthUrl = () => Promise.resolve(`${location.origin}/hmrc-sign-in`);
    });
    await page.locator("#submitAdjustmentBtn").click();
    await fileFromCheckPage(page);
    await expect(page.locator("h1")).toHaveText("HMRC");
    return () => sent.filter((write) => write.path === ADJUST);
  }

  const openPage = (page) => page.goto("http://localhost:3000/hmrc/itsa/ukPropertyAdjustments.html", { waitUntil: "load" });
  const signIn = (page) =>
    page.evaluate((grant) => Object.entries(grant).forEach(([key, value]) => sessionStorage.setItem(key, value)), GRANT);

  async function expectFormAsItWas(page) {
    await expect(page.locator("#summaryContainer")).toBeVisible();
    await expect(page.locator("#adjustTotalRentsReceived")).toHaveValue("100.50");
    await expect(page.locator("#adjustTotalRentsReceived-sum")).toContainText("£5,000.00");
    await expect(page.locator("#recordsSource")).toContainText("landlord.json");
  }

  test("a person who left it finds the form as it was, and a later sign-in sends nothing that they did not check again", async ({
    page,
  }) => {
    const writes = await leaveForSignIn(page);
    await openPage(page);
    await expectFormAsItWas(page);

    await signIn(page);
    await openPage(page);
    await expect(page.locator("#triggerForm")).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(writes()).toEqual([]);
  });

  test("the form that was put back opens the same check page and files the same changes", async ({ page }) => {
    const writes = await leaveForSignIn(page);
    await openPage(page);
    await expectFormAsItWas(page);
    await signIn(page);
    await page.locator("#submitAdjustmentBtn").click();
    for (const detail of ["6 April 2025 to 5 April 2026", "QQ123456C", "XPIS12345678901", "£100.50", "-£40.00"]) {
      await expect(page.locator("#checkPage")).toContainText(detail);
    }
    await fileFromCheckPage(page);
    await expect(page.locator("#adjustmentResults .filing-result")).toBeVisible();
    expect(writes()).toHaveLength(1);
    expect(writes()[0].body).toMatchObject({ income: { totalRentsReceived: 100.5 }, expenses: { repairsAndMaintenance: -40 } });
  });

  test("a send that HMRC refuses after it leaves the figures in the form, as the failure panel says", async ({ page }) => {
    const writes = await leaveForSignIn(page, () => REFUSED);
    await signIn(page);
    await finishSignIn(page);
    await openPage(page);
    await expect(page.locator(".failure-detail")).toContainText("Your figures are still in the form.");
    await expectFormAsItWas(page);
    expect(writes()).toHaveLength(1);
  });
});

test.describe("The check page of taxLiabilityAdjustments.html, beyond the figures", () => {
  test("an empty HMRC record opens the empty form, the File button sends once, and a reload sends nothing again", async ({ page }) => {
    await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: { [LIABILITY_API]: () => ({ status: 404, body: { message: "Not found" } }) },
    });
    const held = await holdWrites(page, LIABILITY_API);
    await reachLiabilityForm(page);
    await expect(page.locator("#statusMessagesContainer")).toContainText(
      "HMRC has no tax liability adjustments on file yet for this tax year.",
    );
    await expect(page.locator("#statusMessagesContainer")).not.toContainText("Loading tax liability adjustments");
    for (const id of ["#incomeTax", "#class4", "#capitalGainsTax"]) await expect(page.locator(id)).toHaveValue("0");

    await fillLiabilityForm(page);
    await page.locator("#saveBtn").click();
    await page.screenshot({ path: "target/itsa-adjustment-check/taxLiabilityAdjustments-none-held.png", fullPage: true });
    await page.locator("#itsaCheckConfirmation").check();
    await page.locator("#itsaCheckFileBtn").dblclick();
    await expect(page.locator("#statusMessagesContainer")).toContainText("Sending the tax liability adjustments to HMRC...");
    await expect.poll(() => held.length).toBe(1);
    expect(held[0].carryBackLossesDecrease).toEqual({ incomeTax: 600, class4: 193.54 });

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.locator("#statusMessagesContainer")).toContainText(OUTCOME_NOT_KNOWN);
    await expect(page.locator("#checkPage")).toBeHidden();
    await expect(page.locator("#loadCriteriaForm")).toBeVisible();
    expect(held).toHaveLength(1);
  });

  const totalDue = (amount) => ({ calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: amount } } });
  const FINAL_ID = "c432a56d-e811-474c-a26a-76fc3bcaefe5";
  const AMENDED_ID = "f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c";
  const calculation = (calculationId, calculationType, day, calculationOutcome = "PROCESSED") => ({
    calculationId,
    calculationType,
    calculationTimestamp: `2025-${day}T10:00:00.000Z`,
    calculationTrigger: "attended",
    calculationOutcome,
  });
  const noneFound = () => ({
    status: 404,
    body: { message: "Not found", error: { hmrcResponseCode: 404, responseBody: { code: "MATCHING_RESOURCE_NOT_FOUND" } } },
  });
  // The calculations that the page reads by their id, as it asks for them.
  const calculationReads = (page) => {
    const reads = [];
    page.on("request", (request) => {
      const { pathname, searchParams } = new URL(request.url());
      if (pathname === CALCULATION_API)
        reads.push({ calculationId: searchParams.get("calculationId"), taxYear: searchParams.get("taxYear") });
    });
    return reads;
  };
  const askedOf = (sent, api) => sent.filter(({ path: asked }) => asked === api);

  for (const { language, file, yearOfLoss, final, estimate } of [
    {
      language: "English",
      file: "taxLiabilityAdjustments.html",
      yearOfLoss: "Tax year of the loss",
      final: "This is the final figure for 2023-24, from your final declaration.",
      estimate: "This is an estimate for 2023-24. HMRC has no final declaration from you for that year, so the figure can change.",
    },
    {
      language: "Welsh",
      file: "../../cy/hmrc/itsa/taxLiabilityAdjustments.html",
      yearOfLoss: "Blwyddyn dreth y golled",
      final: "Dyma’r ffigur terfynol ar gyfer 2023-24, o’ch datganiad terfynol.",
      estimate:
        "Amcangyfrif ar gyfer 2023-24 yw hwn. Nid oes gan CThEF ddatganiad terfynol gennych ar gyfer y flwyddyn honno, felly gall y ffigur newid.",
    },
  ]) {
    test(`the ${language} page reads the final calculation of a declared year, and asks HMRC for no new one`, async ({ page }) => {
      const read = calculationReads(page);
      const sent = await openSignedInPage(page, file, {
        answers: {
          [LIABILITY_API]: {},
          [CALCULATIONS_API]: { calculations: [calculation(FINAL_ID, "final-declaration", "06-01")] },
          [CALCULATION_API]: totalDue(1234.5),
        },
      });
      await expect(page.locator("label[for=taxYear]")).toHaveText(yearOfLoss);
      await reachLiabilityForm(page);
      await page.locator("#showEarlierYearBtn").click();
      await expect(page.locator("#earlierYearFigure")).toHaveText("£1,234.50");
      await expect(page.locator("#earlierYearKind")).toHaveText(final);
      expect(read).toEqual([{ calculationId: FINAL_ID, taxYear: "2023-24" }]);
      expect(askedOf(sent, TRIGGER_API)).toEqual([]);

      await fillLiabilityForm(page);
      await page.locator("#saveBtn").click();
      await fileFromCheckPage(page);
      await expect(page.locator("#adjustmentsResults .filing-result")).toBeVisible();
      expect(sent.at(-1).body.taxYear).toBe("2024-25");
    });

    test(`the ${language} page asks HMRC for an estimate of a year with no calculation`, async ({ page }) => {
      const sent = await openSignedInPage(page, file, {
        answers: { [LIABILITY_API]: {}, [CALCULATIONS_API]: noneFound, [TRIGGER_API]: totalDue(1234.5) },
      });
      await reachLiabilityForm(page);
      await page.locator("#showEarlierYearBtn").click();
      await expect(page.locator("#earlierYearFigure")).toHaveText("£1,234.50");
      await expect(page.locator("#earlierYearKind")).toHaveText(estimate);
      expect(askedOf(sent, TRIGGER_API).map(({ body }) => [body.taxYear, body.calculationType])).toEqual([["2023-24", "in-year"]]);
    });
  }

  const NO_FIGURE = { metadata: { calculationId: FINAL_ID }, messages: { errors: [{ id: "C15507", text: "Not valid" }] } };
  const figure = (page) => page.locator("#earlierYearFigure");
  const kind = (page) => page.locator("#earlierYearKind");
  const failure = (page) => page.locator("#failureDetail");
  const ask = (page) => page.locator("#showEarlierYearBtn").click();
  const pause = () => {
    let release;
    const released = new Promise((resolve) => (release = resolve));
    return { released, release };
  };

  // Answers each read of a calculation by its id.
  const answerReadsById = (page, answers) =>
    page.route(`**${CALCULATION_API}?*`, (route) =>
      route.fulfill({ json: answers[new URL(route.request().url()).searchParams.get("calculationId")] }),
    );

  test("HMRC's figure stands clear of the button that asks for it", async ({ page }) => {
    await openSignedInPage(page, "taxLiabilityAdjustments.html", { answers: { [LIABILITY_API]: {} } });
    await reachLiabilityForm(page);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const [button, label] = await Promise.all(
        ["#showEarlierYearBtn", "#showEarlierYearBtn + dl dt"].map((at) => page.locator(at).boundingBox()),
      );
      expect(label.y - (button.y + button.height), `at ${width} wide`).toBeGreaterThanOrEqual(8);
    }
  });

  test("the latest declared calculation is the one that is read after an amendment", async ({ page }) => {
    const read = calculationReads(page);
    await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: {
        [LIABILITY_API]: {},
        [CALCULATIONS_API]: {
          calculations: [
            calculation(FINAL_ID, "final-declaration", "06-01"),
            calculation(AMENDED_ID, "confirm-amendment", "07-01"),
            calculation("00000002", "in-year", "09-01"),
          ],
        },
        [CALCULATION_API]: totalDue(900),
      },
    });
    await reachLiabilityForm(page);
    await ask(page);
    await expect(figure(page)).toHaveText("£900.00");
    await expect(kind(page)).toHaveText("This is the final figure for 2023-24, from your final declaration.");
    expect(read).toEqual([{ calculationId: AMENDED_ID, taxYear: "2023-24" }]);
  });

  test("a declared calculation with no figure is not called final, and no estimate is asked for", async ({ page }) => {
    const sent = await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: {
        [LIABILITY_API]: {},
        [CALCULATIONS_API]: { calculations: [calculation(FINAL_ID, "final-declaration", "06-01")] },
        [CALCULATION_API]: NO_FIGURE,
        [TRIGGER_API]: totalDue(1234.5),
      },
    });
    await reachLiabilityForm(page);
    await ask(page);
    await expect(figure(page)).toHaveText("No figure from HMRC");
    await expect(kind(page)).toHaveText(
      "HMRC lists your final declaration for 2023-24 with no figure. Find the total in your Self Assessment account on GOV.UK.",
    );
    expect(askedOf(sent, TRIGGER_API)).toEqual([]);
  });

  test("an estimate with no figure is not called an estimate of the year", async ({ page }) => {
    await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: { [LIABILITY_API]: {}, [CALCULATIONS_API]: noneFound, [TRIGGER_API]: NO_FIGURE },
    });
    await reachLiabilityForm(page);
    await ask(page);
    await expect(figure(page)).toHaveText("No figure from HMRC");
    await expect(kind(page)).toHaveText(
      "HMRC gave no figure with its estimate for 2023-24. Check what you sent to HMRC for that year, then show it again.",
    );
  });

  for (const [what, outcome] of [
    ["a later amendment with no figure", "PROCESSED"],
    ["a later amendment that HMRC refused", "REJECTED"],
  ]) {
    test(`the figure of an earlier declaration is not called final beside ${what}`, async ({ page }) => {
      await openSignedInPage(page, "taxLiabilityAdjustments.html", {
        answers: {
          [LIABILITY_API]: {},
          [CALCULATIONS_API]: {
            calculations: [
              calculation(FINAL_ID, "final-declaration", "06-01"),
              calculation(AMENDED_ID, "confirm-amendment", "07-01", outcome),
            ],
          },
        },
      });
      await answerReadsById(page, { [FINAL_ID]: totalDue(900), [AMENDED_ID]: NO_FIGURE });
      await reachLiabilityForm(page);
      await ask(page);
      await expect(figure(page)).toHaveText("£900.00");
      await expect(kind(page)).toHaveText(
        "This is the figure of an earlier declaration for 2023-24, and not the final one. HMRC has a later amendment with no figure yet. Show it again later.",
      );
    });
  }

  test("an estimate beside a declaration that HMRC could not calculate does not say that there is no declaration", async ({ page }) => {
    await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: {
        [LIABILITY_API]: {},
        [CALCULATIONS_API]: { calculations: [calculation(FINAL_ID, "final-declaration", "06-01", "ERROR")] },
        [TRIGGER_API]: totalDue(1234.5),
      },
    });
    await reachLiabilityForm(page);
    await ask(page);
    await expect(figure(page)).toHaveText("£1,234.50");
    await expect(kind(page)).toHaveText(
      "This is an estimate for 2023-24. HMRC also lists a calculation for a final declaration, with no figure, so the figure can change.",
    );
  });

  for (const [what, answer, hmrcWords] of [
    [
      "refuses the list",
      {
        status: 400,
        body: {
          message: "refused",
          error: { hmrcResponseCode: 400, responseBody: { code: "RULE_TAX_YEAR_NOT_SUPPORTED", message: "The tax year is not supported" } },
        },
      },
      "The tax year is not supported (RULE_TAX_YEAR_NOT_SUPPORTED)",
    ],
    [
      "cannot answer",
      { status: 503, body: { message: "unavailable", error: { hmrcResponseCode: 503 } } },
      "HMRC could not take the request just now. Try again later.",
    ],
  ]) {
    for (const [request, answers] of [
      ["the list", { [CALCULATIONS_API]: () => answer }],
      [
        "the calculation",
        {
          [CALCULATIONS_API]: { calculations: [calculation(FINAL_ID, "final-declaration", "06-01")] },
          [CALCULATION_API]: () => answer,
        },
      ],
    ]) {
      test(`the failure panel gives HMRC's words when HMRC ${what}, for ${request}`, async ({ page }) => {
        const sent = await openSignedInPage(page, "taxLiabilityAdjustments.html", {
          answers: { [LIABILITY_API]: {}, [TRIGGER_API]: totalDue(1234.5), ...answers },
        });
        await reachLiabilityForm(page);
        await ask(page);
        await expect(failure(page)).toContainText(hmrcWords);
        await expect(failure(page).locator('[data-part="sent"]')).toHaveText("HMRC has not given that year's figure.");
        await expect(figure(page)).toHaveText("Could not retrieve HMRC's calculation for that year.");
        await expect(page.locator("#showEarlierYearBtn")).toBeEnabled();
        expect(askedOf(sent, TRIGGER_API)).toEqual([]);
      });
    }
  }

  test("the failure panel of one year goes when the person chooses another, and when they ask again", async ({ page }) => {
    await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: { [LIABILITY_API]: {}, [CALCULATIONS_API]: noneFound, [TRIGGER_API]: () => REFUSED, [CALCULATION_API]: totalDue(900) },
    });
    await reachLiabilityForm(page);
    await ask(page);
    await expect(failure(page)).toBeVisible();
    await page.locator("#earlierYear").selectOption("2022-23");
    await expect(failure(page)).toHaveCount(0);

    await ask(page);
    await expect(failure(page)).toBeVisible();
    const held = pause();
    await page.route(`**${CALCULATIONS_API}?*`, async (route) => {
      await held.released;
      await route.fulfill({
        json: {
          calculations: [{ ...calculation(FINAL_ID, "final-declaration", "06-01"), calculationOutcome: undefined, finalDeclaration: true }],
        },
      });
    });
    await ask(page);
    await expect(failure(page)).toHaveCount(0);
    held.release();
    await expect(figure(page)).toHaveText("£900.00");
    await expect(kind(page)).toHaveText("This is the final figure for 2022-23, from your final declaration.");
    await expect(failure(page)).toHaveCount(0);
  });

  test("a figure that HMRC does not say is declared is not called final", async ({ page }) => {
    const unsaid = { calculationId: FINAL_ID, calculationType: "final-declaration", calculationTimestamp: "2023-06-01T10:00:00.000Z" };
    await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: { [LIABILITY_API]: {}, [CALCULATIONS_API]: { calculations: [unsaid] }, [CALCULATION_API]: totalDue(900) },
    });
    await reachLiabilityForm(page);
    await page.locator("#earlierYear").selectOption("2022-23");
    await ask(page);
    await expect(figure(page)).toHaveText("£900.00");
    await expect(kind(page)).toHaveText(
      "HMRC does not say whether you declared this figure for 2022-23. Check it against your tax return for that year.",
    );
  });

  test("a refusal that arrives after another person's load shows nothing on their form", async ({ page }) => {
    await openSignedInPage(page, "taxLiabilityAdjustments.html", { answers: { [LIABILITY_API]: {}, [CALCULATIONS_API]: noneFound } });
    const held = pause();
    await page.route(`**${TRIGGER_API}`, async (route) => {
      await held.released;
      await route.fulfill({ status: REFUSED.status, json: REFUSED.body });
    });
    await reachLiabilityForm(page);
    await ask(page);
    await fillLiabilityForm(page);
    await page.locator("#saveBtn").click();
    await fileFromCheckPage(page);
    await page.locator("#newSearchBtn").click();
    await page.locator("#nino").fill("AB123456C");
    await page.locator("#taxYear").selectOption("2025-26");
    await page.locator("#loadBtn").click();
    await expect(page.locator("#earlierYear")).toHaveValue("2024-25");
    await expect(page.locator("#showEarlierYearBtn")).toBeEnabled();

    const refused = page.waitForResponse((response) => response.url().includes(TRIGGER_API));
    held.release();
    await refused;
    await page.waitForTimeout(500);
    await expect(failure(page)).toHaveCount(0);
    await expect(figure(page)).toHaveText("Not yet retrieved");
    await expect(kind(page)).toBeEmpty();
  });

  test("up to 2022-23 a calculation that is ready to declare, and not declared, is not final", async ({ page }) => {
    const ready = {
      calculationId: FINAL_ID,
      calculationType: "final-declaration",
      calculationTimestamp: "2023-06-01T10:00:00.000Z",
      intentToSubmitFinalDeclaration: true,
      finalDeclaration: false,
    };
    const sent = await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: { [LIABILITY_API]: {}, [CALCULATIONS_API]: { calculations: [ready] }, [TRIGGER_API]: totalDue(700) },
    });
    await reachLiabilityForm(page);
    await page.locator("#earlierYear").selectOption("2022-23");
    await page.locator("#showEarlierYearBtn").click();
    await expect(page.locator("#earlierYearKind")).toContainText("This is an estimate for 2022-23.");
    expect(askedOf(sent, TRIGGER_API).map(({ body }) => body.taxYear)).toEqual(["2022-23"]);
  });

  test("the person chooses among the three years that a loss can reach, and another year clears the figure", async ({ page }) => {
    await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: { [LIABILITY_API]: {}, [CALCULATIONS_API]: noneFound, [TRIGGER_API]: totalDue(1234.5) },
    });
    await reachLiabilityForm(page);
    const earlierYear = page.locator("#earlierYear");
    await expect(earlierYear.locator("option")).toHaveText(["2023-24", "2022-23", "2021-22"]);
    await expect(earlierYear).toHaveValue("2023-24");
    await page.locator("#showEarlierYearBtn").click();
    await expect(page.locator("#earlierYearFigure")).toHaveText("£1,234.50");
    await earlierYear.selectOption("2021-22");
    await expect(page.locator("#earlierYearFigure")).toHaveText("Not yet retrieved");
    await expect(page.locator("#earlierYearKind")).toBeEmpty();
  });

  test("Load another puts the earlier year's figure back in the language of the page", async ({ page }) => {
    await openSignedInPage(page, "../../cy/hmrc/itsa/taxLiabilityAdjustments.html", { answers: { [LIABILITY_API]: {} } });
    await reachLiabilityForm(page);
    await fillLiabilityForm(page);
    await page.locator("#saveBtn").click();
    await fileFromCheckPage(page);
    await page.locator("#newSearchBtn").click();
    await expect(page.locator("#earlierYearFigure")).toHaveText("Heb ei adalw eto");
  });

  test("a Change link goes back to its field, and a corrected amount is the one that is filed", async ({ page }) => {
    const sent = await openSignedInPage(page, "taxLiabilityAdjustments.html", { answers: { [LIABILITY_API]: {} } });
    await reachLiabilityForm(page);
    await fillLiabilityForm(page);
    await page.locator("#saveBtn").click();
    await page.getByRole("link", { name: "Change Class 4 National Insurance decrease" }).click();
    await expect(page.locator("#class4")).toBeFocused();

    await page.locator("#class4").fill("200");
    await page.locator("#saveBtn").click();
    await expect(page.locator("#checkPage")).toContainText("£200.00");
    await fileFromCheckPage(page);
    await expect(page.locator("#adjustmentsResults .filing-result")).toBeVisible();
    expect(sent.at(-1).body.carryBackLossesDecrease).toEqual({ incomeTax: 600, class4: 200 });
  });

  test("with every decrease at 0 the person confirms that HMRC deletes what it holds, and it goes out as a deletion", async ({ page }) => {
    const HELD = { carryBackLossesDecrease: { incomeTax: 600, class4: 193.54 } };
    const sent = await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: { [LIABILITY_API]: { deleted: true, receiptId: "2026-11-27T12:00:00.000Z-2024-25" } },
    });
    await page.route(
      (url) => url.pathname === LIABILITY_API,
      (route) => (route.request().method() === "GET" ? route.fulfill({ json: HELD }) : route.fallback()),
    );
    await reachLiabilityForm(page);
    await expect(page.locator("#incomeTax")).toHaveValue("600");
    await page.locator("#incomeTax").fill("0");
    await page.locator("#class4").fill("0");
    await page.locator("#saveBtn").click();
    await expect(page.locator("#checkPage table")).toHaveCount(0);
    await expect(page.locator("#checkPage")).toContainText("When you file, HMRC deletes it, and the year has none.");
    await expect(page.locator("label[for=itsaCheckConfirmation]")).toHaveText(
      "My carry-back claim saves nothing for this tax year, and I want HMRC to delete the decreases it holds.",
    );
    await page.screenshot({ path: "target/itsa-adjustment-check/taxLiabilityAdjustments-delete-check.png", fullPage: true });
    await fileFromCheckPage(page);
    await expect(page.locator("#adjustmentsResults .filing-result")).toContainText("Tax liability adjustment deleted");
    await expect(page.locator("#adjustmentsResults .filing-result a[href*=receipt]").first()).toBeVisible();
    await expect(page.locator("#adjustmentsCopy")).toContainText("HMRC has deleted the carry-back decrease that it held for this year.");
    await page.screenshot({ path: "target/itsa-adjustment-check/taxLiabilityAdjustments-deleted.png", fullPage: true });
    expect(sent.map(({ method, body }) => [method, body.taxYear, body.carryBackLossesDecrease])).toEqual([
      ["DELETE", "2024-25", undefined],
    ]);
  });

  test("with every decrease at 0 and none held by HMRC the page says that there is nothing to send, and sends nothing", async ({
    page,
  }) => {
    const sent = await openSignedInPage(page, "taxLiabilityAdjustments.html", {
      answers: { [LIABILITY_API]: () => ({ status: 404, body: { message: "Not found" } }) },
    });
    await reachLiabilityForm(page);
    await page.locator("#saveBtn").click();
    await expect(page.locator(".error-summary")).toContainText("There is nothing to send: HMRC holds no decrease for this tax year");
    await expect(page.locator("#checkPage")).toBeHidden();
    expect(sent).toEqual([]);
    await page.locator("#incomeTax").fill("5");
    await page.locator("#saveBtn").click();
    await expect(page.locator("#checkPage")).toContainText("£5.00");
  });
});
