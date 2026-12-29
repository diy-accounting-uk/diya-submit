// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/sheetHost.test.js
//
// The workbook host behind scripts/collabora-sheet-host.js, served over a real local socket with
// no Collabora: the package zip is read and written with zlib alone, the start page opens any
// workbook of the package, and a save replaces that workbook in the saved package zip.

import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";

vi.mock("../../../scripts/lib/video/overlay.js", () => ({
  pointTo: vi.fn(async () => {}),
  highlight: vi.fn(async () => {}),
  typeChar: vi.fn(async () => {}),
  rectOf: vi.fn(async () => ({ left: 8, top: 37, width: 28, height: 28 })),
  click: vi.fn(async () => {}),
}));

import { readZipEntries, workbookEntries, writeZip, packageWithSaves } from "../../../scripts/lib/video/packageZip.js";
import { createSheetHost, mountSheetHosts } from "../../../scripts/lib/video/sheetHost.js";
import { consentAnswerFor } from "../../../scripts/lib/video/consentAnswer.js";
import { validateScript } from "../../../scripts/lib/video/scriptSchema.js";
import { executeAction } from "../../../scripts/lib/video/actions.js";
import * as overlay from "../../../scripts/lib/video/overlay.js";

const PACKAGE = [
  { name: "Cash.xlsx", bytes: Buffer.from("cash workbook") },
  { name: "Sales.xlsx", bytes: Buffer.from("sales workbook ".repeat(50)) },
  { name: "README.txt", bytes: Buffer.from("read me") },
  { name: "Purchases.xlsx", bytes: Buffer.from("purchases workbook") },
];

describe("packageZip", () => {
  test("a written zip reads back to the same entries in the same order", () => {
    const entries = readZipEntries(writeZip(PACKAGE));
    expect(entries.map((entry) => entry.name)).toEqual(["Cash.xlsx", "Sales.xlsx", "README.txt", "Purchases.xlsx"]);
    entries.forEach((entry, i) => expect(entry.bytes.equals(PACKAGE[i].bytes)).toBe(true));
  });

  test("the same entries write the same bytes", () => {
    expect(writeZip(PACKAGE).equals(writeZip(PACKAGE))).toBe(true);
  });

  test("the workbooks are the .xlsx entries, named by file name", () => {
    const workbooks = workbookEntries([{ name: "pkg/Sales.xlsx", bytes: Buffer.from("s") }, ...PACKAGE.slice(2)]);
    expect(workbooks.map((workbook) => workbook.name)).toEqual(["Sales.xlsx", "Purchases.xlsx"]);
  });

  test("a zip with no workbook is refused", () => {
    expect(() => workbookEntries([{ name: "README.txt", bytes: Buffer.from("r") }])).toThrow(/no \.xlsx/);
  });

  test("bytes that are not a zip are refused", () => {
    expect(() => readZipEntries(Buffer.from("not a zip at all, not even close"))).toThrow(/not a zip/);
  });

  test("a saved workbook takes the place of the one it was opened from; the rest stay", () => {
    const entries = packageWithSaves(PACKAGE, new Map([["Sales.xlsx", Buffer.from("saved sales")]]));
    expect(entries.map((entry) => entry.bytes.toString())).toEqual(["cash workbook", "saved sales", "read me", "purchases workbook"]);
  });
});

describe("the sheet host", () => {
  let server;
  let base;
  let dir;
  let host;

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "sheet-host-test-"));
    host = createSheetHost({
      entries: PACKAGE,
      workbooks: workbookEntries(PACKAGE),
      editUrl: "http://collabora:9980/browser/dist/cool.html?",
      wopiBase: "http://host.docker.internal:8099",
      savedPackagePath: path.join(dir, "saved", "package.zip"),
    });
    server = http.createServer((req, res) => host.handle(req, res));
    await new Promise((resolve) => server.listen(0, resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function fileIdFor(query) {
    const page = await (await fetch(`${base}/${query}`)).text();
    const wopiSrc = decodeURIComponent(/WOPISrc=([^&"]+)/.exec(page)[1]);
    return wopiSrc.split("/wopi/files/")[1];
  }

  test("the start page opens the package's first workbook, and ?workbook= names another", async () => {
    const first = await (await fetch(`${base}/`)).text();
    expect(first).toContain("<title>Cash.xlsx</title>");
    const purchases = await (await fetch(`${base}/?workbook=Purchases.xlsx`)).text();
    expect(purchases).toContain("<title>Purchases.xlsx</title>");
    expect(purchases).toContain('action="http://collabora:9980/browser/dist/cool.html?WOPISrc=');
  });

  test("a workbook the package does not hold answers 404 with the names it does hold", async () => {
    const response = await fetch(`${base}/?workbook=Payslips.xlsx`);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("no workbook Payslips.xlsx in the package; it holds Cash.xlsx, Sales.xlsx, Purchases.xlsx");
  });

  test("each load opens a new file id for the same workbook", async () => {
    const one = await fileIdFor("?workbook=Sales.xlsx");
    const two = await fileIdFor("?workbook=Sales.xlsx");
    expect(one).not.toBe(two);
    expect(one.split("-")[0]).toBe("1");
  });

  test("CheckFileInfo and contents serve the workbook the file id names", async () => {
    const id = await fileIdFor("?workbook=Purchases.xlsx");
    const info = await (await fetch(`${base}/wopi/files/${id}`)).json();
    expect(info).toMatchObject({ BaseFileName: "Purchases.xlsx", Size: 18, UserCanWrite: true });
    expect(await (await fetch(`${base}/wopi/files/${id}/contents`)).text()).toBe("purchases workbook");
  });

  test("a save writes the saved package with that workbook replaced, and the next load is the download again", async () => {
    const id = await fileIdFor("?workbook=Sales.xlsx");
    const saved = await fetch(`${base}/wopi/files/${id}/contents`, { method: "POST", body: "typed sales" });
    expect(saved.status).toBe(200);

    const written = readZipEntries(fs.readFileSync(path.join(dir, "saved", "package.zip")));
    expect(written.map((entry) => [entry.name, entry.bytes.toString()])).toEqual([
      ["Cash.xlsx", "cash workbook"],
      ["Sales.xlsx", "typed sales"],
      ["README.txt", "read me"],
      ["Purchases.xlsx", "purchases workbook"],
    ]);
    const served = readZipEntries(Buffer.from(await (await fetch(`${base}/package.zip`)).arrayBuffer()));
    expect(served[1].bytes.toString()).toBe("typed sales");

    const again = await fileIdFor("?workbook=Sales.xlsx");
    expect(await (await fetch(`${base}/wopi/files/${again}/contents`)).text()).toBe("sales workbook ".repeat(50));
  });

  test("saves to two workbooks both reach the saved package", async () => {
    await fetch(`${base}/wopi/files/${await fileIdFor("?workbook=Sales.xlsx")}/contents`, { method: "POST", body: "typed sales" });
    await fetch(`${base}/wopi/files/${await fileIdFor("?workbook=Purchases.xlsx")}/contents`, { method: "POST", body: "typed purchases" });
    const written = readZipEntries(fs.readFileSync(path.join(dir, "saved", "package.zip")));
    expect(written.map((entry) => entry.bytes.toString())).toEqual(["cash workbook", "typed sales", "read me", "typed purchases"]);
  });

  test("a file id for a workbook the package does not hold answers 404", async () => {
    expect((await fetch(`${base}/wopi/files/9-1`)).status).toBe(404);
  });
});

describe("several packages on one sheet host", () => {
  let server;
  let base;

  beforeEach(async () => {
    const hostFor = (key, text) => {
      const entries = [{ name: "Sales.xlsx", bytes: Buffer.from(text) }];
      return createSheetHost({
        entries,
        workbooks: workbookEntries(entries),
        editUrl: "http://collabora:9980/browser/dist/cool.html?",
        wopiBase: `http://host.docker.internal:8099/${key}`,
      });
    };
    const handle = mountSheetHosts(
      new Map([
        ["L2", hostFor("L2", "sole trader sales")],
        ["L5", hostFor("L5", "company sales")],
      ]),
    );
    server = http.createServer((req, res) => handle(req, res));
    await new Promise((resolve) => server.listen(0, resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });

  afterEach(() => new Promise((resolve) => server.close(resolve)));

  test.each([
    ["L2", "sole trader sales"],
    ["L5", "company sales"],
  ])("%s opens its own workbook of a name both have, and keeps its own save", async (key, text) => {
    const page = await (await fetch(`${base}/${key}/?workbook=Sales.xlsx`)).text();
    const wopiPath = new URL(decodeURIComponent(/WOPISrc=([^&"]+)/.exec(page)[1])).pathname;
    expect(wopiPath.startsWith(`/${key}/wopi/files/`)).toBe(true);
    expect(await (await fetch(`${base}${wopiPath}/contents`)).text()).toBe(text);
    expect((await fetch(`${base}${wopiPath}/contents`, { method: "POST", body: "typed" })).status).toBe(200);
    const served = readZipEntries(Buffer.from(await (await fetch(`${base}/${key}/package.zip`)).arrayBuffer()));
    expect(served[0].bytes.toString()).toBe("typed");
  });

  test("a path of no package answers 404 with the ones there are", async () => {
    const response = await fetch(`${base}/L9/`);
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("no package at /L9/; there is /L2/, /L5/");
  });
});

describe("a local app beside the submit site", () => {
  const localApp = { command: "node scripts/collabora-sheet-host.js", url: "http://localhost:8099", readyPattern: "ready" };

  test("keeps the site's consent answer; a local app in place of the site has none", () => {
    expect(consentAnswerFor({ localApp: { ...localApp, besideSite: true } })).toBe("declined");
    expect(consentAnswerFor({ localApp })).toBeNull();
  });

  test("the scene script schema refuses a besideSite that is not true or false", () => {
    const script = JSON.parse(fs.readFileSync("videos/vat-from-excel-self-employed.json", "utf8"));
    expect(() => validateScript(script)).not.toThrow();
    expect(() => validateScript({ ...script, localApp: { ...script.localApp, besideSite: "yes" } })).toThrow(/besideSite/);
  });

  test("the self-employed VAT script drops the package its host writes", () => {
    const script = JSON.parse(fs.readFileSync("videos/vat-from-excel-self-employed.json", "utf8"));
    const drop = script.scenes.flatMap((scene) => scene.steps).find((step) => step.action === "dropFile");
    expect(script.localApp.besideSite).toBe(true);
    expect(script.localApp.command).toContain(`--saved-package ${drop.file}`);
    const saves = script.scenes.flatMap((scene) => scene.steps).filter((step) => step.action === "sheetSave");
    expect(saves).toHaveLength(3);
  });
});

describe("sheetSave", () => {
  // A page with Collabora's Save button, whose press saves and reports the result.
  function sheetPage({ buttons = 1, success = true } = {}) {
    const order = [];
    const listeners = new Set();
    const map = { on: (name, fn) => listeners.add(fn), off: (name, fn) => listeners.delete(fn) };
    const button = {
      first: () => button,
      count: async () => buttons,
      isVisible: async () => true,
      scrollIntoViewIfNeeded: async () => {},
      click: async () => {
        order.push("press");
        setTimeout(() => listeners.forEach((fn) => fn({ commandName: ".uno:Save", success })), 5);
      },
    };
    const page = {
      selectors: [],
      locator: (selector) => {
        page.selectors.push(selector);
        return button;
      },
      screenshot: async () => {},
      evaluate: async (fn, arg) => {
        globalThis.window = { app: { map } };
        try {
          return await fn(arg);
        } finally {
          delete globalThis.window;
        }
      },
    };
    overlay.pointTo.mockImplementation(async () => order.push("pointTo"));
    overlay.click.mockImplementation(async () => order.push("ripple"));
    return { page, order, listeners };
  }

  function stepContext(extra = {}) {
    return { sceneId: "sales", stepIndex: 9, stillsDir: stills, waitPhase: async (body) => body(), ...extra };
  }

  let stills;
  beforeEach(() => {
    stills = fs.mkdtempSync(path.join(os.tmpdir(), "sheet-save-"));
  });
  afterEach(() => fs.rmSync(stills, { recursive: true, force: true }));

  test("points at the Save button, puts the headline to its right, presses it and waits for the save", async () => {
    const { page, order, listeners } = sheetPage();
    const onTargetRect = vi.fn(async () => order.push("headline"));
    const result = await executeAction(page, { action: "sheetSave" }, stepContext({ onTargetRect }));
    expect(page.selectors).toEqual(["#save-button"]);
    expect(onTargetRect).toHaveBeenCalledExactlyOnceWith({ left: 8, top: 37, width: 28, height: 28 }, { toTheRight: true });
    expect(order).toEqual(["pointTo", "headline", "ripple", "press"]);
    expect(listeners.size).toBe(0);
    expect(result.rect).toEqual({ left: 8, top: 37, width: 28, height: 28 });
  });

  test("fails when Collabora refuses the save", async () => {
    const { page } = sheetPage({ success: false });
    await expect(executeAction(page, { action: "sheetSave" }, stepContext())).rejects.toThrow(/refused the save/);
  });

  test("fails, naming the button, when the toolbar has no Save button", async () => {
    const { page, order } = sheetPage({ buttons: 0 });
    await expect(executeAction(page, { action: "sheetSave" }, stepContext())).rejects.toThrow(
      /step 9 \(sheetSave\): target not found: "#save-button"/,
    );
    expect(order).toEqual([]);
  });
});
