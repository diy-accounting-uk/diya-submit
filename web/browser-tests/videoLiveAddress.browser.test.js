// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/videoLiveAddress.browser.test.js
// The recorder's live address: a site on this machine answers for it, and no request reaches the live site.

import { test, expect, chromium } from "@playwright/test";
import express from "express";
import QRCode from "qrcode";
import { LIVE_ORIGIN, barredFromLiveSite, openAtLiveAddress } from "../../scripts/lib/video/liveAddress.js";

const PASS_CODE = "calm-otter-paper-lantern";
const PASS_URL = `${LIVE_ORIGIN}/pass.html?pass=${PASS_CODE}`;

async function listen(app) {
  const server = await new Promise((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((resolve) => server.close(resolve)) };
}

let site;
let signIn;
let browser;
let context;
let siteRequests;

test.beforeAll(async () => {
  const siteApp = express();
  siteApp.use((request, response, next) => {
    siteRequests.push(`${request.method} ${request.originalUrl}`);
    next();
  });
  siteApp.get("/moved", (request, response) => response.redirect(302, "/arrived?by=redirect"));
  siteApp.get("/arrived", (request, response) => response.type("html").send("<!doctype html><title>Arrived</title>"));
  siteApp.post("/api/echo", express.text(), (request, response) => response.json({ body: request.body }));
  siteApp.get("/auth/login-mock-addon.js", (request, response) => response.type("js").send("document.title = 'Simulator sign-in';"));
  siteApp.use(express.static("web/public"));
  site = await listen(siteApp);

  const signInApp = express();
  signInApp.get("/authorize", (request, response) =>
    response.type("html").send(`<!doctype html><form method="post"><button name="to" value="${request.query.to}">Sign in</button></form>`),
  );
  signInApp.post("/authorize", express.urlencoded({ extended: false }), (request, response) =>
    response.redirect(302, `${request.body.to}?code=c1`),
  );
  signIn = await listen(signInApp);

  browser = await chromium.launch(barredFromLiveSite(process.env));
});

test.afterAll(async () => {
  await browser.close();
  await site.close();
  await signIn.close();
});

test.beforeEach(async () => {
  siteRequests = [];
  context = await browser.newContext();
});

test.afterEach(async () => {
  await context.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
});

test("the browser cannot reach the live site by a request that no route answers", async () => {
  const page = await context.newPage();
  await expect(page.goto(`${LIVE_ORIGIN}/robots.txt`)).rejects.toThrow(/ERR_NAME_NOT_RESOLVED/);
});

test("the site on this machine answers every request to the live address", async () => {
  await openAtLiveAddress(context, site.origin);
  const page = await context.newPage();
  const asked = [];
  const failed = [];
  page.on("request", (request) => {
    if (request.url().startsWith(LIVE_ORIGIN)) asked.push(`${request.method()} ${request.url().slice(LIVE_ORIGIN.length)}`);
  });
  page.on("requestfailed", (request) => {
    if (request.url().startsWith(LIVE_ORIGIN)) failed.push(request.url());
  });
  await page.goto(`${LIVE_ORIGIN}/pass.html?pass=${PASS_CODE}`, { waitUntil: "networkidle" });

  expect(await page.evaluate(() => window.location.origin)).toBe(LIVE_ORIGIN);
  expect(asked.length).toBeGreaterThan(5);
  expect(failed).toEqual([]);
  expect([...siteRequests].sort()).toEqual([...asked].sort());
});

test("a posted body and its answer pass through", async () => {
  await openAtLiveAddress(context, site.origin);
  const page = await context.newPage();
  await page.goto(`${LIVE_ORIGIN}/arrived`);
  const answer = await page.evaluate(async () => (await fetch("/api/echo", { method: "POST", body: "nine boxes" })).json());
  expect(answer).toEqual({ body: "nine boxes" });
});

test("a redirect of the site stays at the live address", async () => {
  await openAtLiveAddress(context, site.origin);
  const page = await context.newPage();
  await page.goto(`${LIVE_ORIGIN}/moved`);
  await page.waitForURL(`${LIVE_ORIGIN}/arrived?by=redirect`);
  await expect(page).toHaveTitle("Arrived");
});

for (const [name, returnOrigin] of [
  ["the live address", () => LIVE_ORIGIN],
  ["the site's own address", () => site.origin],
]) {
  test(`a sign-in that returns to ${name} lands on the live address, answered from this machine`, async () => {
    await openAtLiveAddress(context, site.origin);
    const page = await context.newPage();
    await page.goto(`${signIn.origin}/authorize?to=${encodeURIComponent(`${returnOrigin()}/arrived`)}`);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForURL(`${LIVE_ORIGIN}/arrived?code=c1`);
    await expect(page).toHaveTitle("Arrived");
    expect(siteRequests).toEqual(["GET /arrived?code=c1"]);
  });
}

test("the sign-in page at the live address offers the simulator's sign-in", async () => {
  await openAtLiveAddress(context, site.origin);
  const page = await context.newPage();
  await page.goto(`${LIVE_ORIGIN}/auth/login.html`);
  await expect(page).toHaveTitle("Simulator sign-in");
});

test("a request that a step sends from Node goes to the site on this machine", async () => {
  await openAtLiveAddress(context, site.origin);
  const page = await context.newPage();
  const response = await page.request.get(`${LIVE_ORIGIN}/arrived`);
  expect(response.url()).toBe(`${site.origin}/arrived`);
  expect(siteRequests).toEqual(["GET /arrived"]);
});

for (const [kind, qrOptions] of [
  ["physical", { width: 200, margin: 2, errorCorrectionLevel: "H" }],
  ["digital", { width: 250, margin: 2, errorCorrectionLevel: "M" }],
]) {
  test(`the ${kind} pass shows the live address as its link and holds it in its QR code`, async () => {
    await openAtLiveAddress(context, site.origin);
    const page = await context.newPage();
    await page.goto(`${LIVE_ORIGIN}/passes/generate-${kind}.html?code=${PASS_CODE}`);
    await expect(page.locator("#generatedPassUrl")).toHaveText(PASS_URL);

    const pathsOf = (svg) => [...svg.matchAll(/ d="([^"]+)"/g)].map(([, path]) => path);
    const modules = pathsOf(await QRCode.toString(PASS_URL, { type: "svg", ...qrOptions })).at(-1);
    await expect.poll(async () => pathsOf(await page.locator("#generatedPassQrCode").innerHTML())).toContain(modules);
  });
}
