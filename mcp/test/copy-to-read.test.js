// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// copy-to-read.test.js -- a package zip with a workbook twice, through each tool that reads a package: the question that
// the assistant gets, the answer that it gives in `use`, and the names that are refused.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import JSZip from "jszip";
import { writeBookJson } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";

import { declaresFlatRateScheme } from "../../app/services/vatFlatRate.js";
import { asAnyPackage, withSecondCopy, writtenPackage } from "../../app/test-helpers/workbookPackages.js";
import { createSession, openBook } from "../lib/book-tools.js";
import { HOSTED_OVERRIDES } from "../lib/hosted-tools.js";
import { ATTACHED_RECORDS_TOOL_NAMES } from "../lib/hosted-storage-tools.js";
import { TOOLS } from "../lib/server.js";
import { toolErrorText } from "../lib/tool-error-text.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const BOOK_DIRECTORY = resolve(dirname(fileURLToPath(import.meta.url)), "fixtures", "brickwork-pro-ltd-vat");
const OWN = "Purchases.xlsx";
const COPY = "Purchases(AutoRecovered).xlsx";

let directory;
let written;
let twice;
let inTwoFolders;

// Two packages in one zip, each in a folder. A second copy of the purchases in the second one stands for its own.
async function twoFolders(bytes, changed) {
  const both = new JSZip();
  for (const [folder, source] of [
    ["first", bytes],
    ["second", changed],
  ]) {
    const zip = await JSZip.loadAsync(source);
    const names = Object.keys(zip.files).filter((entry) => entry.endsWith(".xlsx"));
    for (const name of names) {
      const file = name.split("/").at(-1);
      if (file === OWN && names.some((other) => other.endsWith(COPY))) continue;
      both.file(`${folder}/${file === COPY ? OWN : file}`, await zip.file(name).async("uint8array"));
    }
  }
  return both.generateAsync({ type: "nodebuffer" });
}

beforeAll(async () => {
  vi.stubEnv("DIYA_SUBMIT_BASE_URL", "https://ci.submit.diyaccounting.co.uk");
  vi.stubEnv("DIY_SUBMIT_BASE_URL", "https://ci.submit.diyaccounting.co.uk");
  directory = mkdtempSync(join(tmpdir(), "copy-to-read-"));
  written = await writtenPackage();
  twice = await withSecondCopy(written);
  inTwoFolders = await twoFolders(written, twice);
});
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

const derive = (bytes, more = {}) =>
  HOSTED_OVERRIDES.derive_vat_return.handler(createSession(), {
    periodEnd: "2025-06-30",
    base64: bytes.toString("base64"),
    fileName: "accounts.zip",
    ...more,
  });
const textOf = (call) =>
  call.then(
    () => "no refusal",
    (error) => toolErrorText(error),
  );
const pathOf = (name, bytes) => {
  const file = join(directory, name);
  writeFileSync(file, bytes);
  return file;
};

describe("a package given in the call", () => {
  it("is refused with each copy, the day it was saved, its entries and its total, and what to do", async () => {
    const lines = (await textOf(derive(twice))).split("\n");
    expect(lines[0]).toBe("This zip has two copies of Purchases.xlsx. Which one is right?");
    expect(lines[1]).toMatch(/^- "Purchases\.xlsx", last saved \d+ \w+ \d{4}, 396 entries that come to £135,342\.25, /);
    expect(lines[2]).toMatch(/^- "Purchases\(AutoRecovered\)\.xlsx", last saved \d+ \w+ \d{4}, 396 entries that come to £134,154\.59$/);
    expect(lines[3]).toContain("ask which one is right. Never choose one yourself.");
    expect(lines.slice(4)).toEqual([`use: ["${OWN}"]`, `use: ["${COPY}"]`]);
  });

  it("is worked out from the copy that the person picked", async () => {
    const [own, copy, alone] = await Promise.all([derive(twice, { use: [OWN] }), derive(twice, { use: [COPY] }), derive(written)]);
    expect(own.boxes).toEqual(alone.boxes);
    expect(copy.boxes.box7).toBeLessThan(own.boxes.box7);
  });

  it("asks for the year end after the copy, and takes both answers in one call", async () => {
    const bytes = await withSecondCopy(await asAnyPackage(written, { yearEnd: "2026-06-30" }), { tab: "Month 01" });
    await expect(derive(bytes, { use: [OWN] })).rejects.toMatchObject({ name: "YearEndQuestionError" });
    expect((await derive(bytes, { use: [OWN], yearEnd: "2026-03-31" })).periodEnd).toBe("2025-06-30");
  });
});

describe("a name that is no copy to read", () => {
  it("is refused by name, with the copies that there are", async () => {
    const text = await textOf(derive(twice, { use: ["Purchases old.xlsx"] }));
    expect(text).toMatch(/^"Purchases old\.xlsx" is not the name of a copy in this zip\. This zip has two copies of Purchases\.xlsx\./);
    expect(text).toContain(`use: ["${COPY}"]`);
  });

  it("is refused beside a name that is one", async () => {
    expect(await textOf(derive(twice, { use: [OWN, "Sales old.xlsx"] }))).toMatch(/^"Sales old\.xlsx" is not one of two copies/);
  });

  it("is refused for both copies of one workbook", async () => {
    expect(await textOf(derive(twice, { use: [OWN, COPY] }))).toMatch(
      /^"Purchases\.xlsx" and "Purchases\(AutoRecovered\)\.xlsx" are copies of the same thing, and only one can be read\./,
    );
  });

  it("is refused with a package that has no copy, a DIYA-GL book, records as text and the open book", async () => {
    const { book, lines } = await openedBook();
    const nothingToChoose = /^"Purchases\.xlsx" is not one of two copies in this zip.+Call the same tool again without that name in use\./;
    for (const call of [
      () => derive(written, { use: [OWN] }),
      () => derive(Buffer.from(writeBookJson(book, lines)), { use: [OWN], fileName: "book.json" }),
      () => derive(Buffer.from(""), { base64: undefined, bookToml: "x", linesJsonl: "", use: [OWN] }),
      () => derive(Buffer.from(""), { base64: undefined, use: [OWN] }),
      () => openBook(createSession(), { path: BOOK_DIRECTORY, use: [OWN] }),
      () => openBook(createSession(), { cloud: true, bookId: "book-1", use: [OWN] }),
      () => TOOLS.write_finance_package.handler(null, { bookPath: BOOK_DIRECTORY, outputDir: directory, use: [OWN] }),
      () => TOOLS.write_finance_package.handler(null, { book, lines, outputDir: directory, use: [OWN] }),
    ]) {
      expect(await textOf(call())).toMatch(nothingToChoose);
    }
  });
});

async function openedBook() {
  const session = createSession();
  await openBook(session, { path: BOOK_DIRECTORY });
  return session;
}

describe("a package opened from a path", () => {
  const purchasesOf = ({ lines }) =>
    lines.filter(({ sourceJournalID }) => sourceJournalID === "purchases").reduce((sum, { amount }) => sum + amount, 0);

  it("asks for the copy, and open_book holds the one picked", async () => {
    const path = pathOf("twice.zip", twice);
    expect(await textOf(openBook(createSession(), { path }))).toContain(`use: ["${COPY}"]`);
    const [own, copy] = [createSession(), createSession()];
    await openBook(own, { path, use: [OWN] });
    await openBook(copy, { path, use: [COPY] });
    expect(purchasesOf(copy)).toBeLessThan(purchasesOf(own));
  });

  it("takes the VAT scheme from the copy that the person picked", async () => {
    const flatRateCopy = { file: "Sales.xlsx", copy: "Sales(AutoRecovered).xlsx", cell: "G4" };
    const path = pathOf("sales-twice.zip", await withSecondCopy(written, flatRateCopy));
    const [own, copy] = [createSession(), createSession()];
    await openBook(own, { path, use: ["Sales.xlsx"] });
    await openBook(copy, { path, use: ["Sales(AutoRecovered).xlsx"] });
    expect([own, copy].map(({ book }) => declaresFlatRateScheme(book))).toEqual([false, true]);
  });

  it("opens a package that is in the zip twice with no difference, and asks nothing", async () => {
    const path = pathOf("same-twice.zip", await twoFolders(written, written));
    const session = createSession();
    await openBook(session, { path });
    const alone = createSession();
    await openBook(alone, { path: pathOf("once.zip", written) });
    expect(purchasesOf(session)).toBe(purchasesOf(alone));
  });

  // Two whole packages are over the 6 MB that one hosted call carries.
  it("takes the folder of a whole package that is there twice", async () => {
    const path = pathOf("two-folders.zip", inTwoFolders);
    const text = await textOf(openBook(createSession(), { path }));
    expect(text).toContain("This zip has two packages, each in a folder.");
    expect(text.split("\n").slice(-2)).toEqual(['use: ["first/"]', 'use: ["second/"]']);
    const [first, second] = [createSession(), createSession()];
    await openBook(first, { path, use: ["first/"] });
    await openBook(second, { path, use: ["second/"] });
    expect(purchasesOf(second)).toBeLessThan(purchasesOf(first));
  });

  it("asks write_finance_package's caller too, and writes the one picked", async () => {
    const bookPath = pathOf("to-write.zip", twice);
    const write = (more) => TOOLS.write_finance_package.handler(null, { bookPath, outputDir: join(directory, "written"), ...more });
    expect(await textOf(write())).toContain(`use: ["${COPY}"]`);
    const { outputDir, files } = await write({ use: [COPY] });
    expect(files).toContain(OWN);
    const zip = new JSZip();
    for (const file of files) zip.file(file, readFileSync(join(outputDir, file)));
    const [again, picked] = [createSession(), createSession()];
    await openBook(again, { path: pathOf("again.zip", await zip.generateAsync({ type: "nodebuffer" })) });
    await openBook(picked, { path: bookPath, use: [COPY] });
    expect(purchasesOf(again)).toBeCloseTo(purchasesOf(picked), 2);
  });
});

describe("the tools that read a package", () => {
  it("each take the names, and say never to choose for the person", () => {
    const schemas = [
      ...["open_book", "write_finance_package"].map((name) => [name, TOOLS[name]]),
      ...[...ATTACHED_RECORDS_TOOL_NAMES, "check_tutorial_step"].map((name) => [name, HOSTED_OVERRIDES[name]]),
    ];
    for (const [name, { inputSchema }] of schemas) {
      expect(inputSchema.use?.description, name).toContain("Never choose a copy yourself.");
      expect(inputSchema, name).toHaveProperty("yearEnd");
    }
  });
});
