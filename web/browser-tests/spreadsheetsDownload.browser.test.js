// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/spreadsheetsDownload.browser.test.js
//
// The download-spreadsheets page over the real page and script, with the downloads API and the
// spreadsheets site answered from fixtures: the list writes each stored name as text, Download
// records the package's zip, and Delete takes a download off the list.

import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";

const PUBLIC_ROOT = path.join(process.cwd(), "web/public");
const BASE = "http://localhost:3000";
const SPREADSHEETS_ORIGIN = "https://ci-spreadsheets.diyaccounting.co.uk";

const CONTENT_TYPES = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".toml": "text/x-toml",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

const CATALOGUE = `[[products]]
id = "Company"
name = "Company"
description = "Accounting spreadsheet for limited companies."

  [[products.periods]]
  date = "2026-03-31"
  label = "March 2026"
  short = "Mar26"
  format = "Excel 2007"
  filename = "GB Accounts Company 2026-03-31 (Mar26) Excel 2007.zip"
`;

// The spreadsheets site's scripts, reduced to the globals the page calls and the page-relative
// addresses they declare. Each one records its own path in window.loadedSpreadsheetsScripts as it runs.
const SPREADSHEETS_SCRIPTS = {
  "/lib/company-register.js": "",
  "/lib/company-lookup.js": `
function companyList(boxId, buttons) {
  var list = document.createElement("ul");
  list.className = "company-list";
  buttons.forEach(function (parts) {
    var item = document.createElement("li");
    var button = document.createElement("button");
    button.type = "button";
    button.className = "company-choice";
    parts.forEach(function (text) {
      var words = document.createElement("span");
      words.textContent = text;
      button.append(words);
    });
    item.append(button);
    list.append(item);
  });
  document.getElementById(boxId).replaceChildren(list);
}
function initCompanyLookup(periods, selectPackage, periodChosen) {
  document.getElementById("company-search-btn").addEventListener("click", function () {
    companyList("company-periods", [
      ["1 April 2025 to 31 March 2026", "Overdue", "Populate with Companies House data"],
      ["1 April 2026 to 31 March 2027", "Computed as the twelve months after the period before", "Populate with Companies House data, no ready-made package"],
    ]);
    document.querySelector("#company-periods button").addEventListener("click", function () { periodChosen({}, "2026-03-31"); });
  });
}
`,
  "/lib/linked-package-note.js": `
var LINKED_PACKAGE_ARTICLE = "articles/linked-workbooks-show-blank-or-wrong-figures.html";
var LINKED_PACKAGE_IMAGE = "images/workbook-links-panel.png";
function linkedPackageNote() { return document.createElement("p"); }
`,
  "/lib/generate-package.js": `
var GENERATE_ENGINE_URL = "/generate/engine/diya-gl-engine.js";
function generatePackageFromRegister() { return Promise.resolve({ kind: "no-package", message: "" }); }
function initGeneratePackage() {
  return {
    choose: function () {
      document.getElementById("company-generate").classList.remove("hidden");
      var name = document.createElement("p");
      name.textContent = "GB Accounts Company 2026-03-31 (Mar26) Excel 2007.zip";
      var again = document.createElement("button");
      again.type = "button";
      again.className = "btn-download btn-primary";
      again.textContent = "Download again";
      document.getElementById("company-generate-result").replaceChildren(name, again);
    },
  };
}
`,
};

function spreadsheetsScript(pathname) {
  return `(window.loadedSpreadsheetsScripts = window.loadedSpreadsheetsScripts || []).push(${JSON.stringify(pathname)});\n${SPREADSHEETS_SCRIPTS[pathname]}`;
}

// The spreadsheets site's scripts as it serves them, with a package builder that answers at once.
const AXE_CORE_PATH = path.join(process.cwd(), "node_modules/axe-core/axe.min.js");
const COPIES_DIR = path.join(process.cwd(), "web/browser-tests/fixtures/spreadsheets-scripts");
const PACKAGE_BUILDER = `
export class IxbrlError extends Error {}
export const loadSchemasFrom = async () => {};
export const buildBookFromRegister = async ({ periodEnd, officers }) => ({
  book: { directors: officers, documentInfo: { periodCoveredStart: "2025-04-01", periodCoveredEnd: periodEnd } },
  lines: [],
  differences: [
    { code: "officers-left-out", values: { officers: [{ name: "Rowan Pike", role: "llp-member", reason: "role" }], places: 7 } },
    { code: "fixed-assets-fall", values: { year: "prior-year", amount: 1250 } },
    { code: "net-assets", values: { year: "prior-year", bookAmount: 8200, fileAmount: 8100 } },
    { code: "no-figures", values: { date: "2025-03-31" } },
    {
      code: "periods-between",
      values: { end: "2027-03-31", nextEnd: "2026-03-31", from: "2025-04-01", to: "2026-03-31", accountsEnd: "2025-03-31" },
    },
    { code: "no-members", values: { reason: "not-looked-up", hasPackage: true } },
  ],
});
export const isTwelveWholeMonths = () => true;
export const savePackageZip = async () => ({ zip: new Uint8Array([80, 75]), filename: "GB Accounts Company 2026-03-31 (Mar26) Excel 2007.zip" });
`;
// The package builder when it refuses to build the book, with the code and the values of the refusal.
function refusingBuilder(code, values) {
  return PACKAGE_BUILDER.replace(
    /export const buildBookFromRegister = [\s\S]*?\n}\);\n/,
    `export const buildBookFromRegister = async () => {
  throw Object.assign(new Error("English of the package"), ${JSON.stringify({ name: "RegisterBookError", code, values })});
};
`,
  );
}
// The address of the tax rates of a company's year on the spreadsheets site.
const RATES_PATH = /^\/generate\/assets\/data\/ltd-\d{4}\.toml$/;
const COMPANY = { companyNumber: "00000001", companyName: "HARBOUR LANE JOINERY LIMITED", companyStatus: "active" };
const DEADLINES = {
  ...COMPANY,
  accountsNextPeriodStart: "2025-04-01",
  accountsNextPeriodEnd: "2026-03-31",
  accountsNextDue: "2026-12-31",
  accountsOverdue: true,
};
const REGISTER = {
  profile: { ...COMPANY, accountsLastPeriodEnd: "2025-03-31" },
  officers: [{ name: "HALDANE, Priya", officerRole: "director", appointedOn: "2019-05-01" }],
  filedAccounts: { status: "pdf", madeUpDate: "2025-03-31" },
};

// A year end in each month, because the longest month is another one in each language.
const YEAR_ENDS = Array.from({ length: 12 }, (_, month) => new Date(Date.UTC(2026, month + 1, 0)));
const CATALOGUE_OF_EVERY_MONTH = [
  '[[products]]\nid = "Company"\nname = "Company"\ndescription = "Accounting spreadsheet for limited companies."',
  ...YEAR_ENDS.map((day) => {
    const date = day.toISOString().slice(0, 10);
    const label = day.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
    return `[[products.periods]]\ndate = "${date}"\nlabel = "${label}"\nshort = "${label}"\nformat = "Excel 2007"\nfilename = "GB Accounts Company ${date} Excel 2007.zip"`;
  }),
].join("\n\n");

const HOSTILE_NAME = "<img src=x onerror=alert(1)>";

function luminance([red, green, blue]) {
  const [r, g, b] = [red, green, blue].map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// The WCAG contrast of two opaque colours, as getComputedStyle writes them.
function contrast(one, other) {
  const parts = [one, other].map((colour) => /^rgb\((\d+), (\d+), (\d+)\)$/.exec(colour).slice(1).map(Number));
  const [lighter, darker] = parts.map(luminance).sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

function json(route, status, body) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

// The site from web/public, the spreadsheets site's catalogue and scripts, and a downloads API over
// account.downloads (newest first), which records each request in account.requests. With
// account.entitled false the downloads API refuses every request with 403, as for an account without
// Resident Pro.
async function serveSite(page, account) {
  account.requests = [];
  await page.addInitScript(() => {
    localStorage.setItem("consent.analytics", "declined");
    localStorage.setItem("cognitoIdToken", "id-token");
    localStorage.setItem("cognitoAccessToken", "access-token");
    localStorage.setItem("userInfo", JSON.stringify({ email: "pro@test.diyaccounting.co.uk", given_name: "Alex" }));
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === SPREADSHEETS_ORIGIN) {
      if (url.pathname === "/catalogue.toml") {
        return route.fulfill({ status: 200, contentType: "text/plain", body: account.catalogue ?? CATALOGUE });
      }
      if (account.realScripts && url.pathname === "/generate/engine/diya-gl-engine.js") {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript",
          headers: { "Access-Control-Allow-Origin": "*" },
          body: account.builder ?? PACKAGE_BUILDER,
        });
      }
      if (RATES_PATH.test(url.pathname)) {
        account.ratesRequests = [...(account.ratesRequests ?? []), `${request.method()} ${url.pathname}`];
        return route.fulfill({ status: account.ratesStatus ?? 200, headers: { "Access-Control-Allow-Origin": "*" }, body: "" });
      }
      if (url.pathname === account.missingScript) return route.fulfill({ status: 404, body: "" });
      if (url.pathname in SPREADSHEETS_SCRIPTS) {
        return route.fulfill({
          status: 200,
          contentType: "application/javascript",
          headers: { "Access-Control-Allow-Origin": "*" },
          body: account.realScripts
            ? fs.readFileSync(path.join(COPIES_DIR, path.basename(url.pathname)), "utf-8")
            : spreadsheetsScript(url.pathname),
        });
      }
      return route.fulfill({ status: 404, body: "" });
    }
    if (url.hostname !== "localhost") return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    const pathname = decodeURIComponent(url.pathname);
    if (pathname.startsWith("/api/v1/spreadsheets/downloads") && account.entitled === false) {
      account.requests.push({ method: request.method(), body: request.postData() });
      return json(route, 403, { message: "Forbidden - missing or insufficient bundle entitlement", code: "BUNDLE_ENTITLEMENT_REQUIRED" });
    }
    if (pathname === "/api/v1/spreadsheets/downloads") {
      account.requests.push({ method: request.method(), body: request.postData() });
      if (request.method() === "POST") {
        const body = JSON.parse(request.postData());
        const download = { id: "0123456789abcdef", ...body, downloadedAt: "2026-12-01T09:00:00.000Z" };
        account.downloads = [download, ...account.downloads];
        return json(route, 200, { status: "added", download, downloads: account.downloads });
      }
      return json(route, 200, { downloads: account.downloads });
    }
    const one = pathname.match(/^\/api\/v1\/spreadsheets\/downloads\/([^/]+)$/);
    if (one && request.method() === "DELETE") {
      account.requests.push({ method: "DELETE", id: one[1] });
      account.downloads = account.downloads.filter((download) => download.id !== one[1]);
      return json(route, 200, { status: "removed", downloads: account.downloads });
    }
    if (pathname === "/api/v1/public/company-deadlines") {
      return json(route, 200, url.searchParams.has("q") ? { items: [COMPANY] } : { ...DEADLINES, ...account.deadlines });
    }
    if (pathname === "/api/v1/public/company-register") return json(route, 200, REGISTER);
    if (pathname === "/api/v1/bundle") return json(route, 200, { bundles: [{ bundleId: "resident-pro" }], settings: {} });
    if (pathname.startsWith("/api/")) return json(route, 200, {});
    if (pathname === "/submit.environment-name.txt") return route.fulfill({ status: 200, contentType: "text/plain", body: "ci" });
    const filePath = path.join(PUBLIC_ROOT, pathname === "/" ? "index.html" : pathname);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return route.fulfill({
        status: 200,
        contentType: CONTENT_TYPES[path.extname(filePath)] || "application/octet-stream",
        body: fs.readFileSync(filePath),
      });
    }
    return route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
  });
}

// What axe finds on the whole page, the order of its headings included.
async function axeViolations(page) {
  if (!(await page.evaluate(() => Boolean(window.axe)))) await page.addScriptTag({ path: AXE_CORE_PATH });
  return page.evaluate(async () =>
    (await window.axe.run()).violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`),
  );
}

// Chooses the company and its first year end with the keyboard, and leaves the focus on Generate.
async function chooseYearEnd(page) {
  await page.locator("#company-query").fill("harbour");
  await page.keyboard.press("Enter");
  await page.locator("#company-matches button").press("Enter");
  await expect(page.locator("#company-periods h3")).toBeFocused();
  expect(await axeViolations(page), "the year ends").toEqual([]);
  await page.locator("#company-periods button").first().press("Enter");
  await expect(page.locator("#company-generate-btn")).toBeVisible();
  await page.locator("#company-generate-btn").focus();
}

test.describe("Download spreadsheets", () => {
  test("a stored name that holds markup is written as text, and runs nothing", async ({ page }) => {
    const dialogs = [];
    page.on("dialog", async (dialog) => {
      dialogs.push(dialog.message());
      await dialog.dismiss();
    });
    await serveSite(page, {
      downloads: [
        {
          id: "fedcba9876543210",
          kind: "package",
          url: `${SPREADSHEETS_ORIGIN}/zips/hostile.zip`,
          name: HOSTILE_NAME,
          downloadedAt: "2026-12-01T09:00:00.000Z",
        },
      ],
    });
    await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });

    const item = page.locator("#downloadsList li");
    await expect(item).toHaveCount(1, { timeout: 15000 });
    await expect(item.locator(".downloads-list-name")).toHaveText(HOSTILE_NAME);
    await expect(page.locator("#downloadsList img")).toHaveCount(0);
    await expect(item.locator(".downloads-list-delete")).toHaveAttribute("aria-label", `Delete ${HOSTILE_NAME} from the list`);
    expect(dialogs).toEqual([]);
  });

  test("Download links to the package's zip on the spreadsheets site and records it on the list", async ({ page }) => {
    const account = { downloads: [] };
    await serveSite(page, account);
    await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });
    await expect(page.locator("#downloadsListEmpty")).toBeVisible({ timeout: 15000 });

    const zipUrl = `${SPREADSHEETS_ORIGIN}/zips/${encodeURIComponent("GB Accounts Company 2026-03-31 (Mar26) Excel 2007.zip")}`;
    const button = page.locator("#downloadPackageBtn");
    await expect(button).toHaveAttribute("href", zipUrl);
    await page.evaluate(() => {
      const link = document.getElementById("downloadPackageBtn");
      link.addEventListener("click", (event) => event.preventDefault(), { once: true });
      link.click();
    });

    await expect(page.locator("#downloadsList li")).toHaveCount(1);
    const posted = account.requests.find((request) => request.method === "POST");
    expect(JSON.parse(posted.body)).toEqual({ kind: "package", url: zipUrl, name: "Company March 2026 (Excel 2007)" });
    await expect(page.locator("#downloadsList li .downloads-list-link")).toHaveAttribute("href", zipUrl);
  });

  test("records the package's own address when Google's tag adds its query to the link at the click", async ({ page }) => {
    const account = { downloads: [] };
    await serveSite(page, account);
    await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });
    await expect(page.locator("#downloadsListEmpty")).toBeVisible({ timeout: 15000 });

    const zipUrl = `${SPREADSHEETS_ORIGIN}/zips/${encodeURIComponent("GB Accounts Company 2026-03-31 (Mar26) Excel 2007.zip")}`;
    await expect(page.locator("#downloadPackageBtn")).toHaveAttribute("href", zipUrl);
    await page.evaluate(() => {
      const link = document.getElementById("downloadPackageBtn");
      document.addEventListener("mousedown", () => (link.href += "?_gl=1*abc*_ga*MTIz"), { once: true });
      link.addEventListener("click", (event) => event.preventDefault(), { once: true });
      link.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      link.click();
    });

    await expect(page.locator("#downloadsList li")).toHaveCount(1);
    const posted = account.requests.find((request) => request.method === "POST");
    expect(JSON.parse(posted.body).url).toBe(zipUrl);
  });

  test("loads the spreadsheets scripts in order and points the linked package note at the spreadsheets site", async ({ page }) => {
    const account = { downloads: [] };
    await serveSite(page, account);
    await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });
    await expect(page.locator("#downloadsListEmpty")).toBeVisible({ timeout: 15000 });
    await page.waitForFunction(() => typeof window.initGeneratePackage === "function" && window.LINKED_PACKAGE_IMAGE?.startsWith("https:"));

    const loaded = await page.evaluate(() => ({
      scripts: window.loadedSpreadsheetsScripts,
      article: window.LINKED_PACKAGE_ARTICLE,
      image: window.LINKED_PACKAGE_IMAGE,
      note: typeof window.linkedPackageNote,
    }));

    expect(loaded.scripts).toEqual([
      "/lib/company-register.js",
      "/lib/company-lookup.js",
      "/lib/linked-package-note.js",
      "/lib/generate-package.js",
    ]);
    expect(loaded.article).toBe(`${SPREADSHEETS_ORIGIN}/articles/linked-workbooks-show-blank-or-wrong-figures.html`);
    expect(loaded.image).toBe(`${SPREADSHEETS_ORIGIN}/images/workbook-links-panel.png`);
    expect(loaded.note).toBe("function");
    await expect(page.locator("#company-search-btn")).toBeEnabled();
  });

  for (const pagePath of ["/spreadsheets/download.html", "/cy/spreadsheets/download.html"]) {
    test(`the list of year ends shows each one whole on ${pagePath}`, async ({ page }) => {
      await serveSite(page, { downloads: [], catalogue: CATALOGUE_OF_EVERY_MONTH });
      await page.goto(`${BASE}${pagePath}`, { waitUntil: "networkidle" });
      await expect(page.locator("#period-select option")).toHaveCount(12);
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 900 });
        const [shown, needed] = await page.locator("#period-select").evaluate((select) => {
          const own = select.getBoundingClientRect().width;
          select.style.width = "max-content";
          const whole = select.getBoundingClientRect().width;
          select.style.width = "";
          return [own, whole];
        });
        expect(shown, `at ${width}`).toBeGreaterThanOrEqual(needed);
      }
    });
  }

  for (const colorScheme of ["light", "dark"]) {
    test(`Generate for a company has the contrast of WCAG AA in each state, in the ${colorScheme} scheme`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await serveSite(page, { downloads: [], realScripts: true });
      await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });
      await page.locator("#company-query").fill("harbour");
      await page.locator("#company-search-btn").click();
      await page.locator("#company-matches button").click();
      await page.locator("#company-periods button").first().click();
      const generate = page.locator("#company-generate-btn");
      await expect(generate).toBeVisible();

      // A colour changes over a moment, so the colours are read when the change is over.
      const expectContrast = async (state, { isDisabled = false, isFocused = false } = {}) => {
        const look = await generate.evaluate(async (button) => {
          await Promise.all(button.getAnimations().map((animation) => animation.finished));
          const { color, backgroundColor, borderTopColor, outlineColor, outlineStyle, boxShadow } = getComputedStyle(button);
          const card = getComputedStyle(button.closest(".form-container")).backgroundColor;
          return {
            color,
            backgroundColor,
            borderTopColor,
            outlineColor,
            outlineStyle,
            ringEdge: /^rgb\([^)]*\)/.exec(boxShadow)?.[0],
            card,
          };
        });
        expect(contrast(look.color, look.backgroundColor), `the words, ${state}`).toBeGreaterThanOrEqual(4.5);
        if (!isDisabled) expect(contrast(look.borderTopColor, look.card), `the edge, ${state}`).toBeGreaterThanOrEqual(3);
        if (isFocused) {
          expect(look.outlineStyle, `the ring, ${state}`).toBe("solid");
          const ring = [look.outlineColor, look.ringEdge].filter(Boolean).map((colour) => contrast(colour, look.card));
          expect(Math.max(...ring), `the ring, ${state}`).toBeGreaterThanOrEqual(3);
        }
      };

      await page.mouse.move(0, 0);
      await expectContrast("at rest");
      await generate.hover();
      await expectContrast("under the pointer");
      await page.mouse.down();
      await expectContrast("pressed");
      await page.mouse.move(0, 0);
      await page.mouse.up();
      await page.locator("#company-periods button").last().focus();
      await page.keyboard.press("Tab");
      await expect(generate).toBeFocused();
      await expectContrast("with the focus", { isFocused: true });
      await generate.hover();
      await expectContrast("with the focus and the pointer", { isFocused: true });
      await generate.evaluate((button) => (button.disabled = true));
      await expectContrast("disabled", { isDisabled: true });
      await page.mouse.move(0, 0);
      await expectContrast("disabled, away from the pointer", { isDisabled: true });
    });
  }

  test("the year-end buttons and Download again look like the page's other buttons, with their words apart", async ({ page }) => {
    await serveSite(page, { downloads: [] });
    await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });
    await page.locator("#product-select").selectOption("Company");
    await page.locator("#company-search-btn").click();
    const yearEnds = page.locator("#company-periods button");
    await expect(yearEnds).toHaveCount(2);
    await yearEnds.first().click();
    const again = page.getByRole("button", { name: "Download again" });
    await expect(again).toBeVisible();

    const lookOf = (button) =>
      button.evaluate((node) => {
        const { backgroundColor, borderColor, borderRadius, color, fontWeight } = getComputedStyle(node);
        return { backgroundColor, borderColor, borderRadius, color, fontWeight };
      });
    await page.mouse.move(0, 0);
    const look = await lookOf(page.locator("#company-generate-btn"));
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const button of [yearEnds.nth(0), yearEnds.nth(1), again]) await expect.poll(() => lookOf(button), `at ${width}`).toEqual(look);
      const [first, second] = await yearEnds.evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect()));
      expect(second.top - first.bottom, `between the year ends at ${width}`).toBeGreaterThan(7);
      const field = await page.locator("#company-query").boundingBox();
      const find = await page.locator("#company-search-btn").boundingBox();
      expect(find.y - (field.y + field.height), `between the field and Find company at ${width}`).toBeGreaterThan(7);
      const words = await yearEnds.first().evaluate((button) => [...button.children].map((part) => part.getBoundingClientRect()));
      for (const [index, part] of words.slice(1).entries()) {
        const before = words[index];
        expect(Math.max(part.left - before.right, part.top - before.bottom), `between the words at ${width}`).toBeGreaterThan(3);
      }
      const broken = await yearEnds.evaluateAll((buttons) =>
        buttons
          .flatMap((button) => [...button.children])
          .filter((part) => {
            const range = document.createRange();
            const text = part.firstChild;
            return [...text.data.matchAll(/\S+/g)].some(({ index, 0: word }) => {
              range.setStart(text, index);
              range.setEnd(text, index + word.length);
              return range.getClientRects().length > 1;
            });
          })
          .map((part) => part.textContent),
      );
      expect(broken, `words cut at ${width}`).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `at ${width}`).toBe(0);
    }
  });

  for (const [language, pagePath, words] of [
    [
      "English",
      "/spreadsheets/download.html",
      {
        yearEndOption: "March 2026 (Excel 2007)",
        matches: "1 company matches. Choose one.",
        yearEnd: ["1 April 2025 to 31 March 2026, accounts due 31 December 2026", "Overdue", "Populate with Companies House data"],
        selected: "Year end 31 March 2026. Selected in the year-end list. Generate fills a package with Companies House data.",
        generate: "Generate HARBOUR LANE JOINERY LIMITED 31 March 2026 spreadsheets",
        ready: "The package is ready.",
        headings: ["What is in the package", "Check these before you rely on the package"],
        differences: [
          "The book leaves out 1 officer: Rowan Pike (member of a limited liability partnership) holds a role the book does not carry.",
          "Prior year: fixed assets fall by £1,250 more than the charge and the disposals in the fixed asset note.",
          "Prior year: the book's net assets are £8,200 and the file's £8,100.",
          "The register holds accounts to 31 March 2025, but no figures could be read from them. Type the opening balances from the filed accounts.",
          "The book ends 31 March 2027, after the register's next period end 31 March 2026. The opening balances are those of the accounts to 31 March 2025, the last on the register, so what the company did from 1 April 2025 to 31 March 2026 is not in them. Correct them from the accounts of that time.",
        ],
        refusals: {
          "period-end-before-register": "The period end 31 March 2026 is before the register's next period end 30 September 2026.",
          "tax-rates-not-loaded": "The tax rates for the year ended 31 March 2026 did not load. Check your connection, then try again.",
        },
        noRates: "The package builder has no tax rates for the year ended 31 March 2026.",
        notTwelveMonths: "No package is built for the period 10 April 2025 to 31 March 2026.",
        lastAccounts: "for the year ended 31 March 2025, are a PDF",
        again: "Download again",
      },
    ],
    [
      "Welsh",
      "/cy/spreadsheets/download.html",
      {
        yearEndOption: "Mawrth 2026 (Excel 2007)",
        matches: "Mae 1 cwmni yn cyfateb. Dewiswch un.",
        yearEnd: ["1 Ebrill 2025 hyd at 31 Mawrth 2026, dyddiad cau’r cyfrifon 31 Rhagfyr 2026", "Yn hwyr", "Llenwi â data Tŷ’r Cwmnïau"],
        selected:
          "Diwedd blwyddyn 31 Mawrth 2026. Wedi’i ddewis yn y rhestr o ddiweddau blwyddyn. Mae Cynhyrchu yn llenwi pecyn â data Tŷ’r Cwmnïau.",
        generate: "Cynhyrchu taenlenni HARBOUR LANE JOINERY LIMITED 31 Mawrth 2026",
        ready: "Mae’r pecyn yn barod.",
        headings: ["Beth sydd yn y pecyn", "Gwiriwch y rhain cyn dibynnu ar y pecyn"],
        differences: [
          "Mae’r llyfr yn gadael 1 swyddog allan: mae gan Rowan Pike (aelod o bartneriaeth atebolrwydd cyfyngedig) rôl nad yw’r llyfr yn ei chynnwys.",
          "Y flwyddyn flaenorol: mae’r asedau sefydlog yn gostwng £1,250 yn fwy na’r tâl a’r gwarediadau yn y nodyn asedau sefydlog.",
          "Y flwyddyn flaenorol: asedau net y llyfr yw £8,200 a rhai’r ffeil £8,100.",
          "Mae’r gofrestr yn dal cyfrifon hyd at 31 Mawrth 2025, ond ni ellid darllen unrhyw ffigurau ohonynt. Teipiwch y balansau agoriadol o’r cyfrifon a ffeiliwyd.",
          "Mae’r llyfr yn gorffen ar 31 Mawrth 2027, ar ôl diwedd cyfnod nesaf y gofrestr, 31 Mawrth 2026. Y balansau agoriadol yw rhai’r cyfrifon hyd at 31 Mawrth 2025, yr olaf ar y gofrestr, felly nid yw’r hyn a wnaeth y cwmni o 1 Ebrill 2025 hyd at 31 Mawrth 2026 ynddynt. Cywirwch nhw o gyfrifon y cyfnod hwnnw.",
        ],
        refusals: {
          "period-end-before-register": "Mae diwedd y cyfnod, 31 Mawrth 2026, cyn diwedd cyfnod nesaf y gofrestr, 30 Medi 2026.",
          "tax-rates-not-loaded":
            "Ni lwythodd y cyfraddau treth ar gyfer y flwyddyn a ddaeth i ben ar 31 Mawrth 2026. Gwiriwch eich cysylltiad, yna rhowch gynnig arall arni.",
        },
        noRates: "Nid oes gan yr adeiladwr pecynnau gyfraddau treth ar gyfer y flwyddyn a ddaeth i ben ar 31 Mawrth 2026.",
        notTwelveMonths: "Ni chaiff pecyn ei adeiladu ar gyfer y cyfnod 10 Ebrill 2025 hyd at 31 Mawrth 2026.",
        lastAccounts: "ar gyfer y flwyddyn a ddaeth i ben 31 Mawrth 2025",
        again: "Lawrlwytho eto",
      },
    ],
  ]) {
    test(`the ${language} page has the year ends, the lookup and the package in ${language}, and records the same name`, async ({
      page,
    }) => {
      const account = { downloads: [], realScripts: true };
      await page.clock.setFixedTime(new Date("2026-03-01T10:00:00Z"));
      await serveSite(page, account);
      await page.goto(`${BASE}${pagePath}`, { waitUntil: "networkidle" });
      await expect(page.locator("#period-select option").first()).toHaveText(words.yearEndOption);
      await expect(page.locator("#downloadPackageBtn")).toHaveAttribute("data-package-name", "Company March 2026 (Excel 2007)");

      await page.locator("#company-query").fill("harbour");
      await page.locator("#company-search-btn").click();
      await expect(page.locator("#company-status")).toHaveText(words.matches);
      await page.locator("#company-matches button").click();
      const yearEnd = page.locator("#company-periods button").first();
      await expect(yearEnd.locator("span")).toHaveText(words.yearEnd);
      await yearEnd.click();
      await expect(page.locator("#company-status")).toHaveText(words.selected);

      const generate = page.locator("#company-generate-btn");
      await expect(generate).toHaveText(words.generate);
      await generate.click();
      await expect(page.locator("#company-generate-status")).toHaveText(words.ready);
      await expect(page.locator("#company-generate-download")).toHaveText(words.again);
      await expect(page.locator("#company-generate-result h3")).toHaveText(words.headings);
      await expect(page.locator("#company-generate-result ul").last().locator("li")).toHaveText(words.differences);
      await expect(page.locator("#company-generate-result")).toContainText(words.lastAccounts);
      await expect(page.locator("#company-generate-prompt")).toBeFocused();
      expect(account.ratesRequests).toEqual(["HEAD /generate/assets/data/ltd-2025.toml"]);
      expect(await axeViolations(page)).toEqual([]);
    });

    for (const [code, refusal] of Object.entries(words.refusals)) {
      test(`the refusal ${code} gives its reason in ${language}, and no package`, async ({ page }) => {
        const values = { periodEnd: "2026-03-31", nextEnd: "2026-09-30", end: "2026-03-31" };
        await serveSite(page, { downloads: [], realScripts: true, builder: refusingBuilder(code, values) });
        await page.goto(`${BASE}${pagePath}`, { waitUntil: "networkidle" });
        await chooseYearEnd(page);
        await page.keyboard.press("Enter");
        await expect(page.locator("#company-generate-status")).toHaveText(refusal);
        await expect(page.locator("#company-generate-result")).toBeEmpty();
        await expect(page.locator("#company-generate-prompt")).toBeFocused();
        expect(await axeViolations(page)).toEqual([]);
      });
    }

    for (const [year, account, refusal] of [
      ["with no tax rates on the spreadsheets site", { ratesStatus: 403 }, words.noRates],
      ["that is not twelve whole months", { deadlines: { accountsNextPeriodStart: "2025-04-10" } }, words.notTwelveMonths],
    ]) {
      test(`a year ${year} is refused in ${language} before the package builder loads`, async ({ page }) => {
        const loaded = [];
        page.on("request", (request) => loaded.push(new URL(request.url()).pathname));
        await serveSite(page, { downloads: [], realScripts: true, ...account });
        await page.goto(`${BASE}${pagePath}`, { waitUntil: "networkidle" });
        const rates = page.waitForResponse((response) => response.url().endsWith("/generate/assets/data/ltd-2025.toml"));
        await chooseYearEnd(page);
        expect((await rates).request().method()).toBe("HEAD");
        await page.keyboard.press("Enter");
        await expect(page.locator("#company-generate-status")).toContainText(refusal);
        await expect(page.locator("#company-generate-btn")).toBeFocused();
        expect(loaded).not.toContain("/generate/engine/diya-gl-engine.js");
        expect(await axeViolations(page)).toEqual([]);
      });
    }
  }

  for (const [language, pagePath, generated, stored, again] of [
    [
      "English",
      "/spreadsheets/download.html",
      "Company package for SC123456, year ended 31 March 2026",
      "Company March 2026 (Excel 2007)",
      "Delete Company March 2026 (Excel 2007) from the list",
    ],
    [
      "Welsh",
      "/cy/spreadsheets/download.html",
      "Pecyn cwmni ar gyfer SC123456, y flwyddyn a ddaeth i ben 31 Mawrth 2026",
      "Company Mawrth 2026 (Excel 2007)",
      "Dileu Company Mawrth 2026 (Excel 2007) o’r rhestr",
    ],
  ]) {
    test(`the ${language} list gives each year end in words, and a package keeps its zip's file name`, async ({ page }) => {
      const url = `${SPREADSHEETS_ORIGIN}/zips/${encodeURIComponent("GB Accounts Company 2026-03-31 (Mar26) Excel 2007.zip")}`;
      await serveSite(page, {
        downloads: [
          { id: "0123456789abcdef", kind: "generated", companyNumber: "SC123456", yearEnd: "2026-03-31" },
          { id: "fedcba9876543210", kind: "package", url, name: "Company March 2026 (Excel 2007)" },
        ],
      });
      await page.goto(`${BASE}${pagePath}`, { waitUntil: "networkidle" });
      await expect(page.locator("#downloadsList .downloads-list-name")).toHaveText([generated, stored]);
      await expect(page.locator("#downloadsList .downloads-list-delete").nth(1)).toHaveAttribute("aria-label", again);
      await expect(page.locator("#downloadsList .downloads-list-link")).toHaveAttribute("href", url);
    });
  }

  test("Find company stays disabled when the company lookup cannot be loaded", async ({ page }) => {
    const account = { downloads: [], missingScript: "/lib/company-lookup.js" };
    await serveSite(page, account);
    await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });
    await page.locator("#product-select").selectOption("Company");

    await expect(page.locator("#company-status")).toHaveText(
      "The company lookup could not be loaded. You can still choose a year end from the list.",
      { timeout: 15000 },
    );
    await expect(page.locator("#company-search-btn")).toBeDisabled();
  });

  test("Delete takes a download off the list", async ({ page }) => {
    const account = {
      downloads: [
        {
          id: "0123456789abcdef",
          kind: "generated",
          companyNumber: "SC123456",
          yearEnd: "2026-03-31",
          downloadedAt: "2026-12-01T09:00:00.000Z",
        },
      ],
    };
    await serveSite(page, account);
    await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });
    const item = page.locator("#downloadsList li");
    await expect(item).toContainText("SC123456", { timeout: 15000 });
    await expect(item.locator(".downloads-list-generate")).toBeVisible();

    await item.locator(".downloads-list-delete").click();

    await expect(page.locator("#downloadsList li")).toHaveCount(0);
    await expect(page.locator("#downloadsListEmpty")).toBeVisible();
    expect(account.requests.filter((request) => request.method === "DELETE")).toEqual([{ method: "DELETE", id: "0123456789abcdef" }]);
  });

  test("an account without Resident Pro sees one message that names it, and no form or downloads list", async ({ page }) => {
    const account = { entitled: false, downloads: [] };
    await serveSite(page, account);
    await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });

    const alerts = page.locator("#statusMessagesContainer [role='alert']");
    await expect(alerts).toHaveCount(1, { timeout: 15000 });
    await expect(alerts).toContainText("Resident Pro");
    await expect(alerts.locator("a[href='/bundles.html']")).toHaveCount(1);
    await expect(page.locator("#statusMessagesContainer .status-message")).toHaveCount(1);
    await expect(page.locator("#downloadView")).toBeHidden();
    await expect(page.locator("#downloadPackageBtn")).toBeHidden();
    await expect(page.locator("#downloadsListView")).toBeHidden();
  });

  test("an account with Resident Pro sees the form and its downloads list, with no message", async ({ page }) => {
    const account = { downloads: [] };
    await serveSite(page, account);
    await page.goto(`${BASE}/spreadsheets/download.html`, { waitUntil: "networkidle" });

    await expect(page.locator("#downloadsListEmpty")).toBeVisible({ timeout: 15000 });
    await expect(page.locator("#downloadView")).toBeVisible();
    await expect(page.locator("#downloadPackageBtn")).toBeVisible();
    await expect(page.locator("#downloadsListView")).toBeVisible();
    await expect(page.locator("#statusMessagesContainer [role='alert']")).toHaveCount(0);
  });
});
