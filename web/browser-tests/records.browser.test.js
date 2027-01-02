// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/records.browser.test.js
// The records page: a file chosen is read in the browser and saved as a new DIYA-GL book through the
// book storage route, the account's DIYA-GL books list with each version and what made it, and a
// download follows the download route's link. The storage routes are stood in for here.

import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import JSZip from "jszip";
import {
  asAnyPackage,
  packagesInFolders,
  withDamagedCopy,
  withForeignWorkbook,
  withSecondCopy,
  withTurnoverTypedOver,
  writtenPackage,
} from "@app/test-helpers/workbookPackages.js";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

const PUBLIC_ROOT = path.join(process.cwd(), "web/public");
const BOOKS_DIR = path.join(process.cwd(), "mcp/test/fixtures");
const RECORDS_URL = "http://localhost:3000/records.html";
const SIGNED_LINK = "http://localhost:3000/signed-download/Precision-Code-Ltd-diya-gl.json";

const CONTENT_TYPES = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".toml": "text/x-toml",
  ".txt": "text/plain",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

async function zippedBook(directory) {
  const zip = new JSZip();
  zip.file("book.toml", fs.readFileSync(path.join(BOOKS_DIR, directory, "book.toml")));
  zip.file("lines.jsonl", fs.readFileSync(path.join(BOOKS_DIR, directory, "lines.jsonl")));
  return zip.generateAsync({ type: "nodebuffer" });
}

const STORED_BOOK = {
  bookId: "11111111-2222-4333-8444-555555555555",
  title: "Precision Code Ltd",
  product: "ltd",
  periodCoveredStart: "2025-04-01",
  periodCoveredEnd: "2026-03-31",
  latestVersion: 8,
  versions: [
    { version: 1, createdAt: "2026-11-01T10:00:00.000Z", change: { tool: "import" } },
    { version: 2, createdAt: "2026-11-02T10:00:00.000Z", change: { tool: "edit_lines", editCount: 2 } },
    { version: 3, createdAt: "2026-11-03T10:00:00.000Z", change: { tool: "undo_book_change", restoredVersion: 1 } },
    { version: 4, createdAt: "2026-11-04T10:00:00.000Z", change: { tool: "add_sale_line", editCount: 1 } },
    { version: 5, createdAt: "2026-11-05T10:00:00.000Z", change: { tool: "change_line", editCount: 3 } },
    { version: 6, createdAt: "2026-11-06T10:00:00.000Z", change: { tool: "set_dividend", editCount: 1 } },
    { version: 7, createdAt: "2026-11-07T10:00:00.000Z", change: { tool: "reverse_entry", editCount: 1 } },
    { version: 8, createdAt: "2026-11-08T10:00:00.000Z", change: { tool: "set_statement_balance", editCount: 1 } },
  ],
};

// The site from web/public, and stand-ins for the book routes that record what the page sends.
async function serveSite(page, { books = [STORED_BOOK] } = {}) {
  const calls = { puts: [], downloads: [] };
  await page.addInitScript(() => {
    try {
      localStorage.setItem("cognitoIdToken", "mock-id-token");
      localStorage.setItem("userInfo", JSON.stringify({ sub: "user1", email: "records@test.diyaccounting.co.uk" }));
    } catch {}
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.hostname !== "localhost") return route.fulfill({ status: 200, contentType: "application/javascript", body: "" });
    if (url.pathname === "/api/v1/bundle") return json({ bundles: [], tokensRemaining: 0 });
    if (url.pathname === "/api/v1/books" && request.method() === "GET") return json({ books });
    if (/^\/api\/v1\/books\/[^/]+$/.test(url.pathname) && request.method() === "PUT") {
      const body = JSON.parse(request.postData());
      calls.puts.push({ path: url.pathname, body });
      books = [
        ...books,
        {
          ...STORED_BOOK,
          bookId: url.pathname.split("/").pop(),
          title: body.title,
          latestVersion: 1,
          versions: [{ version: 1, createdAt: "2026-11-28T00:00:00.000Z", change: body.change }],
        },
      ];
      return json({ metadata: { latestVersion: 1, latestETag: "etag-1" } });
    }
    if (/\/download$/.test(url.pathname)) {
      calls.downloads.push(url.pathname + url.search);
      return json({ url: SIGNED_LINK, filename: "Precision-Code-Ltd-diya-gl.json", format: url.searchParams.get("format"), version: 3 });
    }
    if (url.pathname.startsWith("/signed-download/")) return route.fulfill({ status: 200, contentType: "text/plain", body: "file" });
    if (url.pathname.startsWith("/api/")) return json({});
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === "/") pathname = "/index.html";
    const filePath = path.join(PUBLIC_ROOT, pathname);
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return route.fulfill({
        status: 200,
        contentType: CONTENT_TYPES[path.extname(filePath)] || "application/octet-stream",
        body: fs.readFileSync(filePath),
      });
    }
    return route.fulfill({ status: 404, contentType: "text/plain", body: "Not found" });
  });
  return calls;
}

test.describe("the records page", () => {
  test("lists each DIYA-GL book with its versions and what made each one, newest first", async ({ page }) => {
    await serveSite(page);
    await page.goto(RECORDS_URL, { waitUntil: "domcontentloaded" });

    const item = page.locator(`#bookList li[data-book-id="${STORED_BOOK.bookId}"]`);
    await expect(item.locator("h3")).toHaveText("Precision Code Ltd");
    await expect(item).toContainText("2025-04-01 to 2026-03-31, version 8");
    await expect(item.locator(".record-versions li")).toHaveText([
      "2026-11-08 A bank statement balance recorded by an assistant",
      "2026-11-07 1 line changes by an assistant",
      "2026-11-06 The company's dividend or registers changed by an assistant",
      "2026-11-05 3 line changes by an assistant",
      "2026-11-04 1 line changes by an assistant",
      "2026-11-03 Undo, back to version 1",
      "2026-11-02 2 line changes by an assistant",
      "2026-11-01 Uploaded on this page",
    ]);
    await expect(item.locator("button")).toHaveText(["Package zip", "DIYA-GL zip", "DIYA-GL book as JSON", "Every version, for git"]);
  });

  test("saves a chosen DIYA-GL zip as a new DIYA-GL book read in the browser, and lists it", async ({ page }) => {
    const calls = await serveSite(page, { books: [] });
    await page.goto(RECORDS_URL, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#bookList")).toContainText("No DIYA-GL book is saved in your account yet.");

    await page
      .locator("#uploadFile")
      .setInputFiles({ name: "precision.zip", mimeType: "application/zip", buffer: await zippedBook("precision-code-ltd-full") });

    await expect(page.locator("#uploadResult")).toContainText("as a new DIYA-GL book with 736 lines.");
    expect(calls.puts).toHaveLength(1);
    const { path: putPath, body } = calls.puts[0];
    expect(putPath).toMatch(/^\/api\/v1\/books\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(body).toMatchObject({
      product: "ltd",
      periodCoveredStart: "2025-04-01",
      periodCoveredEnd: "2026-03-31",
      change: { tool: "import" },
    });
    const stored = await JSZip.loadAsync(Buffer.from(body.zipBase64, "base64"));
    expect(Object.keys(stored.files).sort()).toEqual(["book.toml", "lines.jsonl", "report.json"]);
    await expect(page.locator("#bookList .record-versions li")).toHaveText(["2026-11-28 Uploaded on this page"]);
  });

  test("a save the account cannot keep shows the refusal with a link to the subscriptions page", async ({ page }) => {
    await serveSite(page, { books: [] });
    const refusal = {
      message: "Keeping a DIYA-GL book in your account comes with Resident Pro.",
      code: "records-need-resident-pro",
      subscribeUrl: "/bundles.html",
    };
    await page.route("**/api/v1/books/*", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify(refusal) });
    });
    await page.goto(RECORDS_URL, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#bookList")).toContainText("No DIYA-GL book is saved in your account yet.");

    await page
      .locator("#uploadFile")
      .setInputFiles({ name: "precision.zip", mimeType: "application/zip", buffer: await zippedBook("precision-code-ltd-full") });

    const result = page.locator("#uploadResult");
    await expect(result).toContainText("The file was not saved: Keeping a DIYA-GL book in your account comes with Resident Pro.");
    await expect(result.getByRole("link", { name: "Go to the subscriptions page" })).toHaveAttribute("href", "/bundles.html");
  });

  test("a second change of the file while the first is saving saves no second DIYA-GL book", async ({ page }) => {
    const calls = await serveSite(page, { books: [] });
    let releaseSave;
    const saving = new Promise((resolve) => {
      releaseSave = resolve;
    });
    await page.route("**/api/v1/books/*", async (route) => {
      if (route.request().method() !== "PUT") return route.fallback();
      await saving;
      return route.fallback();
    });
    await page.goto(RECORDS_URL, { waitUntil: "domcontentloaded" });
    await expect(page.locator("#bookList")).toContainText("No DIYA-GL book is saved in your account yet.");

    const upload = page.locator("#uploadFile");
    await upload.setInputFiles({ name: "precision.zip", mimeType: "application/zip", buffer: await zippedBook("precision-code-ltd-full") });
    await expect(upload).toBeDisabled();
    await upload.dispatchEvent("change");
    releaseSave();

    await expect(page.locator("#uploadResult")).toContainText("as a new DIYA-GL book with 736 lines.");
    await expect(upload).toBeEnabled();
    expect(calls.puts).toHaveLength(1);
  });

  test("a download button follows the download route's link for that book and format", async ({ page }) => {
    const calls = await serveSite(page);
    await page.goto(RECORDS_URL, { waitUntil: "domcontentloaded" });

    await page.locator('#bookList button[data-format="json"]').click();

    await page.waitForURL(SIGNED_LINK);
    expect(calls.downloads).toEqual([`/api/v1/books/${STORED_BOOK.bookId}/versions/latest/download?format=json`]);
  });

  for (const [prefix, words] of [
    [
      "",
      "These records use the VAT Flat Rate Scheme, and Submit cannot write their spreadsheet package yet. Use the workbook that you keep.",
    ],
    ["cy/", "Defnyddiwch y gweithlyfr yr ydych yn ei gadw."],
  ]) {
    test(`a package that the scheme keeps back says why beside its button (${prefix || "en"})`, async ({ page }) => {
      await serveSite(page);
      await page.route(/\/download\?format=zip/, (route) =>
        route.fulfill({
          status: 422,
          contentType: "application/json",
          body: JSON.stringify({ code: "flat-rate-package", message: "server words" }),
        }),
      );
      await page.addInitScript((language) => localStorage.setItem("siteLanguage", language), prefix ? "cy" : "en");
      await page.goto(RECORDS_URL.replace("records.html", `${prefix}records.html`), { waitUntil: "domcontentloaded" });
      await page.locator('#bookList button[data-format="zip"]').click();
      const result = page.locator("#bookList .record-download-result");
      await expect(result).toContainText(words);
      await expect(result).not.toContainText("server words");
    });
  }

  for (const [prefix, width] of [
    ["", 390],
    ["", 320],
    ["cy/", 320],
  ]) {
    test(`the page does not scroll sideways at ${width} pixels, with a package kept back (${prefix || "en"})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await serveSite(page);
      await page.route(/\/download\?format=zip/, (route) =>
        route.fulfill({ status: 422, contentType: "application/json", body: JSON.stringify({ code: "flat-rate-package", message: "m" }) }),
      );
      await page.addInitScript((language) => localStorage.setItem("siteLanguage", language), prefix ? "cy" : "en");
      await page.goto(RECORDS_URL.replace("records.html", `${prefix}records.html`), { waitUntil: "load" });
      await page.locator('#bookList button[data-format="zip"]').click();
      await expect(page.locator("#bookList .record-download-result")).not.toHaveText("");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  }

  for (const width of [1440, 390, 320]) {
    test(`the download buttons stand 16 pixels apart at ${width} pixels`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await serveSite(page);
      await page.goto(RECORDS_URL, { waitUntil: "load" });
      await expect(page.locator("#bookList button")).not.toHaveCount(0);
      const boxes = await page
        .locator("#bookList .record-downloads button")
        .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().toJSON()));
      for (const [index, box] of boxes.slice(1).entries()) {
        const before = boxes[index];
        const gap = box.top >= before.bottom ? box.top - before.bottom : box.left - before.right;
        expect(gap).toBeGreaterThanOrEqual(16);
      }
    });
  }

  test("the every-version button downloads the book's versions file", async ({ page }) => {
    const calls = await serveSite(page);
    await page.goto(RECORDS_URL, { waitUntil: "domcontentloaded" });

    const button = page.locator('#bookList button[data-format="diya-gl-history"]');
    await expect(button).toHaveText("Every version, for git");
    await button.click();

    await page.waitForURL(SIGNED_LINK);
    expect(calls.downloads).toEqual([`/api/v1/books/${STORED_BOOK.bookId}/versions/latest/download?format=diya-gl-history`]);
  });

  test("a link naming a book and a format starts that download once signed in", async ({ page }) => {
    const calls = await serveSite(page);
    await page.goto(`${RECORDS_URL}?bookId=${STORED_BOOK.bookId}&format=diya-gl-zip&clientId=client-1`, { waitUntil: "domcontentloaded" });

    await page.waitForURL(SIGNED_LINK);
    expect(calls.downloads).toEqual([`/api/v1/books/${STORED_BOOK.bookId}/versions/latest/download?format=diya-gl-zip&clientId=client-1`]);
  });
});

test.describe("a workbook saved to the account", () => {
  test.beforeEach(() => test.setTimeout(180_000));
  const upload = (page, buffer) => page.locator("#uploadFile").setInputFiles({ name: "accounts.zip", mimeType: "application/zip", buffer });

  test("is saved with a warning when its accounts are not the figures of its entries", async ({ page }) => {
    const calls = await serveSite(page);
    await page.goto(RECORDS_URL);
    await upload(page, await withTurnoverTypedOver(await writtenPackage(), 342700));
    await expect(page.locator("#uploadResult")).toContainText("Saved", { timeout: 120_000 });
    await expect(page.locator("#uploadAgreement")).toContainText("The DIYA-GL book has the entries.");
    await expect(page.locator("#uploadAgreement li").first()).toHaveText(
      "Your workbook shows turnover of £342,700.00. We work it out as £341,700.00.",
    );
    expect(calls.puts).toHaveLength(1);
  });

  test("asks for the year end that its entries do not agree with, and saves with the answer", async ({ page }) => {
    const calls = await serveSite(page);
    await page.goto(RECORDS_URL);
    await upload(page, await asAnyPackage(await writtenPackage(), { yearEnd: "2026-06-30" }));
    await expect(page.locator("#uploadResult legend")).toHaveText("What is the year end?", { timeout: 120_000 });
    expect(calls.puts).toHaveLength(0);
    await page.getByLabel("31 March 2026").check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator("#uploadResult")).toContainText("Saved", { timeout: 120_000 });
    await expect(page.locator("#uploadResult")).toBeFocused();
    await expect(page.locator("#uploadAgreement")).toBeHidden();
    expect(calls.puts[0].body.periodCoveredEnd).toBe("2026-03-31");
  });

  const result = (page) => page.locator("#uploadResult");
  const LONG = { timeout: 120_000 };
  const savedLines = async ({ body }) =>
    (await JSZip.loadAsync(Buffer.from(body.zipBase64, "base64"))).file(/lines\.jsonl$/)[0].async("string");

  for (const [language, url, legend, intro, saved] of [
    ["English", RECORDS_URL, "Which one is right?", "This zip has 2 copies of Purchases.xlsx.", "Saved"],
    [
      "Welsh",
      RECORDS_URL.replace("/records", "/cy/records"),
      "Pa un sy’n gywir?",
      "Mae gan y zip hwn 2 o gopïau o Purchases.xlsx.",
      "Wedi",
    ],
  ]) {
    test(`asks which copy of a workbook is right, by keyboard, and saves the one picked, in ${language}`, async ({ page }) => {
      const calls = await serveSite(page);
      await page.goto(url);
      await upload(page, await withSecondCopy(await writtenPackage()));
      await expect(result(page).locator("legend")).toHaveText(legend, LONG);
      await expect(result(page).locator("#recordsQuestionIntro")).toHaveText(intro);
      await expect(result(page).locator("input").first()).toBeFocused();
      await expect(result(page).locator("input:checked")).toHaveCount(0);
      await page.keyboard.press("ArrowDown");
      await expect(result(page).locator("input").nth(1)).toBeChecked();
      expect(calls.puts).toHaveLength(0);
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(result(page)).toContainText(saved, LONG);
      await expect(result(page)).toBeFocused();
      expect(calls.puts).toHaveLength(1);
      expect(await savedLines(calls.puts[0])).toContain("12.34");
    });
  }

  test("asks for the year end after the copy, and saves with both answers", async ({ page }) => {
    const calls = await serveSite(page);
    await page.goto(RECORDS_URL);
    await upload(page, await withSecondCopy(await asAnyPackage(await writtenPackage(), { yearEnd: "2026-06-30" }), { tab: "Month 01" }));
    await result(page).locator("input").nth(1).check(LONG);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(result(page).locator("legend")).toHaveText("What is the year end?", LONG);
    await expect(result(page).locator("input").first()).toBeFocused();
    await page.getByLabel("31 March 2026").check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(result(page)).toContainText("Saved", LONG);
    expect(calls.puts).toHaveLength(1);
    expect(calls.puts[0].body.periodCoveredEnd).toBe("2026-03-31");
    expect(await savedLines(calls.puts[0])).toContain("12.34");
  });

  test("names a copy that does not open and does not offer it, and saves the one that is left", async ({ page }) => {
    const calls = await serveSite(page);
    await page.goto(RECORDS_URL);
    await upload(page, await withDamagedCopy(await writtenPackage()));
    await expect(result(page)).toContainText("“Purchases(1).xlsx” cannot be used: it does not open", LONG);
    await expect(result(page).locator("input")).toHaveCount(1);
    await result(page).locator("input").check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(result(page)).toContainText("Saved", LONG);
    expect(calls.puts).toHaveLength(1);
  });

  test("asks which of two whole packages is right, and saves the one picked", async ({ page }) => {
    const calls = await serveSite(page);
    await page.goto(RECORDS_URL);
    const written = await writtenPackage();
    const other = await withSecondCopy(written, { copy: "Purchases.xlsx" });
    await upload(page, await packagesInFolders({ "Accounts": written, "Accounts copy": other }));
    await expect(result(page).locator("#recordsQuestionIntro")).toHaveText("This zip has 2 packages, each in a folder.", LONG);
    await page.getByLabel("“Accounts copy/”").check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(result(page)).toContainText("Saved", LONG);
    expect(await savedLines(calls.puts[0])).toContain("12.34");
  });

  for (const [language, url, notRead, notUsed] of [
    [
      "English",
      RECORDS_URL,
      "“Budget.xlsx” was not read, because it is no file of the package.",
      "“Purchases(AutoRecovered).xlsx” was not used, because you chose another copy.",
    ],
    [
      "Welsh",
      RECORDS_URL.replace("/records", "/cy/records"),
      "Ni ddarllenwyd “Budget.xlsx”",
      "Ni ddefnyddiwyd “Purchases(AutoRecovered).xlsx”, oherwydd eich bod wedi dewis copi arall.",
    ],
  ]) {
    test(`names the workbook that was not read and the copy not picked, before the save and after it, in ${language}`, async ({ page }) => {
      await serveSite(page);
      let save;
      const isHeld = new Promise((resolve) => (save = resolve));
      let isAsked = false;
      await page.route("**/api/v1/books/*", async (route) => {
        isAsked = true;
        await isHeld;
        return route.fallback();
      });
      await page.goto(url);
      await upload(page, await withForeignWorkbook(await withSecondCopy(await writtenPackage())));
      await result(page).locator("input").first().check(LONG);
      await result(page).getByRole("button").click();
      await expect.poll(() => isAsked, LONG).toBe(true);
      await expect(page.locator("#uploadAgreement")).toContainText(notRead);
      await expect(result(page)).toContainText(notUsed);
      const before = await result(page).textContent();
      save();
      await expect(result(page)).not.toHaveText(before);
      await expect(page.locator("#uploadAgreement")).toContainText(notRead);
      await expect(result(page)).toContainText(notUsed);
      await upload(page, await zippedBook("brickwork-pro-ltd-vat"));
      await expect(result(page)).toContainText("171", LONG);
      await expect(page.locator("#uploadAgreement")).toBeHidden();
      await expect(result(page)).not.toContainText("Purchases");
    });
  }

  test("a failed save after an answer is said where the focus is", async ({ page }) => {
    await serveSite(page);
    await page.route("**/api/v1/books/*", (route) => route.fulfill({ status: 500, json: { message: "storage-error" } }));
    await page.goto(RECORDS_URL);
    await upload(page, await withDamagedCopy(await writtenPackage()));
    await result(page).locator("input").check(LONG);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(result(page)).toContainText("The file was not saved: storage-error", LONG);
    await expect(result(page)).toBeFocused();
  });

  for (const [language, url, saved, problem, again] of [
    ["English", RECORDS_URL, "Saved", "Your DIYA-GL books could not be listed: storage-error", "Try again"],
    [
      "Welsh",
      RECORDS_URL.replace("/records", "/cy/records"),
      "Wedi cadw",
      "Nid oedd modd rhestru eich llyfrau DIYA-GL: storage-error",
      "Rhowch gynnig arall arni",
    ],
  ]) {
    test(`a file that is saved is said to be saved when the list then fails, and the list is read again, in ${language}`, async ({
      page,
    }) => {
      const calls = await serveSite(page);
      await page.goto(url);
      await expect(page.locator("#bookList h3")).toHaveCount(1);
      let isListed = false;
      await page.route(/\/api\/v1\/books$/, (route) =>
        isListed ? route.fallback() : route.fulfill({ status: 500, json: { message: "storage-error" } }),
      );
      await upload(page, await zippedBook("brickwork-pro-ltd-vat"));
      const list = page.locator("#bookList");
      await expect(list.getByRole("alert")).toHaveText(problem, LONG);
      await expect(result(page)).toContainText(saved);
      expect(calls.puts).toHaveLength(1);
      await expect(list.locator("h3")).toHaveCount(1);

      const button = list.getByRole("button", { name: again });
      await button.focus();
      await page.keyboard.press("Enter");
      await expect(list.getByRole("alert")).toHaveText(problem);
      await expect(button).toBeFocused();
      isListed = true;
      await page.keyboard.press("Enter");
      await expect(list.locator("h3")).toHaveCount(2);
      await expect(list.getByRole("alert")).toHaveCount(0);
      await expect(list).toBeFocused();
      await expect(result(page)).toContainText(saved);
      expect(calls.puts).toHaveLength(1);
    });
  }

  test("the file field takes a corrected zip of the same name", async ({ page }) => {
    await serveSite(page);
    await page.goto(RECORDS_URL);
    await upload(page, Buffer.from("no zip"));
    await expect(result(page)).toContainText("The file was not saved");
    const chooser = page.waitForEvent("filechooser");
    await page.locator("#uploadFile").click();
    await chooser;
    await expect(page.locator("#uploadFile")).toHaveValue("");
  });
});
