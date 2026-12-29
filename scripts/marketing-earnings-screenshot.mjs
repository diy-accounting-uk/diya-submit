// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability DEV-74 Take the marketing site's picture of an affiliate's earnings
// - **Use when:** the earnings card or a pass card of the Bundles page changes, or a price or a commission rate changes.
// - **Does:** marketing-earnings-screenshot.mjs starts the simulator lane and signs in through the mock OAuth form. It subscribes the made-up affiliate at the simulator checkout. It asks the simulator commission route for referrals in each state of the ledger. It checks the figures that the Bundles page shows against EARNINGS_SHOWN, and stops when one differs. It writes the earnings card and the pass card as one 1080 by 1350 PNG.
// - **Run:** `npm run marketing:earnings-screenshot`; `npm run marketing:earnings-screenshot -- --out <file>`
// - **Entry:** `scripts/marketing-earnings-screenshot.mjs:main`
// - **Files:** scripts/marketing-earnings-screenshot.mjs, scripts/site-screenshots.mjs, app/bin/simulatorCommissionRoutes.js, web/marketing/screens/submit-affiliate-earnings/credit-and-cash.png, app/unit-tests/scripts/marketingEarningsScreenshot.test.js
// - **Keywords:** marketing screenshot, affiliate earnings, commission, credit, cash, made-up data, post picture, simulator
// - **Related:** DEV-47
// @end-capability

// scripts/marketing-earnings-screenshot.mjs
//
// Usage: node scripts/marketing-earnings-screenshot.mjs [--out <file>]

import { chromium } from "playwright";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configuredOrigin, signIn, startSimulator } from "./site-screenshots.mjs";

export const PICTURE_FILE = "web/marketing/screens/submit-affiliate-earnings/credit-and-cash.png";

// The Bundles page sets a pass's figures three to a row from 640 pixels.
export const VIEWPORT = { width: 640, height: 800 };
export const PICTURE_SIZE = { width: 1080, height: 1350 };

export const EARNINGS_SHOWN = {
  credit: { held: "£0.00", payable: "£0.00", paid: "£0.75" },
  cash: { held: "£6.60", payable: "£3.69", paid: "£0.00" },
  subscribers: "3",
};

const FRAME_STYLE = `
  #earningsPicture {
    position: fixed;
    inset: 0;
    z-index: 2147483647;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 18px;
    padding: 20px;
    background: #e6eaf3;
  }
  #earningsPicture > * { margin: 0; }
  #earningsPicture > #commissionEarnings {
    padding: 18px 24px;
    background: var(--c-paper);
    border: 1px solid var(--c-rule-subtle);
    border-radius: var(--radius-card);
  }
  #earningsPicture h3 { margin-top: 0; }
  #earningsPicture .pass-url,
  #earningsPicture .pass-url ~ * { display: none; }
`;

export function parseArgs(argv) {
  const args = { out: PICTURE_FILE };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--out" || !argv[i + 1]) throw new Error(`unknown argument ${argv[i]}; use --out <file>`);
    args.out = argv[++i];
  }
  return args;
}

async function subscribe(page, bundleId) {
  const checkout = await page.evaluate(async (bundle) => {
    const response = await fetch("/api/v1/billing/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${localStorage.getItem("cognitoIdToken")}` },
      body: JSON.stringify({ bundleId: bundle }),
    });
    return { status: response.status, body: await response.json() };
  }, bundleId);
  const checkoutUrl = checkout.body.data?.checkoutUrl ?? checkout.body.checkoutUrl;
  if (!checkoutUrl) throw new Error(`The checkout gave no address: ${JSON.stringify(checkout)}`);
  await page.goto(checkoutUrl, { waitUntil: "domcontentloaded" });
  await page.getByText("Subscription activated").first().waitFor({ timeout: 15000 });
}

async function referCustomers(page, simulatorUrl) {
  const referrerSub = await page.evaluate(() => JSON.parse(localStorage.getItem("userInfo")).sub);
  const response = await page.request.post(new URL("/api/v1/simulator/commission", simulatorUrl).toString(), {
    data: { action: "affiliateWithReferrals", referrerSub, asOf: new Date().toISOString() },
  });
  if (!response.ok()) throw new Error(`The referrals were not made: ${await response.text()}`);
  return (await response.json()).code;
}

async function readEarnings(page, code) {
  const amount = async (form, state) =>
    (await page.locator(`#commissionEarnings [data-earnings-form="${form}"] [data-earnings="${state}"]`).innerText()).split(": ")[1];
  const totals = async (form) => ({
    held: await amount(form, "held"),
    payable: await amount(form, "payable"),
    paid: await amount(form, "paid"),
  });
  return {
    credit: await totals("credit"),
    cash: await totals("cash"),
    subscribers: await page.locator(`[data-pass-code="${code}"] [data-figure="subscribers"] dd`).innerText(),
  };
}

export function assertEarnings(shown) {
  if (JSON.stringify(shown) !== JSON.stringify(EARNINGS_SHOWN)) {
    throw new Error(`The page shows ${JSON.stringify(shown)}, and the post names ${JSON.stringify(EARNINGS_SHOWN)}`);
  }
}

async function frameCards(page, code) {
  await page.addStyleTag({ content: FRAME_STYLE });
  return page.evaluate((passCode) => {
    const frame = document.createElement("div");
    frame.id = "earningsPicture";
    frame.append(
      document.getElementById("commissionEarnings"),
      document.querySelector(`#generatedPassesList [data-pass-code="${passCode}"]`),
    );
    document.getElementById("myGeneratedPasses").append(frame);
    return frame.lastElementChild.getBoundingClientRect().bottom;
  }, code);
}

async function main() {
  const file = path.resolve(parseArgs(process.argv.slice(2)).out);
  const simulator = await startSimulator();
  let browser = null;
  try {
    const pageOrigin = configuredOrigin();
    browser = await chromium.launch({
      args: [`--host-resolver-rules=MAP ${new URL(pageOrigin).host} ${new URL(simulator.url).host}`],
    });
    const context = await browser.newContext({
      storageState: await signIn(browser, { pageOrigin }),
      viewport: VIEWPORT,
      deviceScaleFactor: PICTURE_SIZE.width / VIEWPORT.width,
      locale: "en-GB",
      colorScheme: "light",
    });
    await context.addInitScript(() => {
      localStorage.setItem("consent.rum", "declined");
      localStorage.setItem("consent.analytics", "declined");
    });
    const page = await context.newPage();
    await page.goto(`${pageOrigin}/bundles.html`, { waitUntil: "load" });
    await subscribe(page, "resident-vat");
    const code = await referCustomers(page, simulator.url);

    await page.goto(`${pageOrigin}/bundles.html`, { waitUntil: "load" });
    await page.locator('#commissionEarnings [data-earnings-form="cash"]').waitFor({ timeout: 20000 });
    await page.locator(`[data-pass-code="${code}"] .pass-figures`).waitFor({ timeout: 20000 });
    assertEarnings(await readEarnings(page, code));

    const bottom = await frameCards(page, code);
    if (bottom > VIEWPORT.height) throw new Error(`The cards end at ${bottom} pixels, below the picture's ${VIEWPORT.height}`);
    await page.evaluate(() => document.fonts.ready);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await page.screenshot({ path: file, animations: "disabled" });
    console.log(`Wrote ${path.relative(process.cwd(), file)}`);
  } finally {
    await browser?.close();
    simulator.stop();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
