// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/test-helpers/workbookPackages.js
// Spreadsheet packages for a test, made in memory from the package that the diya-gl engine writes for a fixture
// book: one with a figure typed over in its accounts, one with sales that have no date, and one with the tabs "Month 01"
// to "Month 12" of an "(Any)" package. The engine writes a workbook with its saved results, and a figure typed over works
// them out again, as a spreadsheet program does.

import { fileURLToPath } from "node:url";
import path from "path";
import JSZip from "jszip";
import { refreshZipCachedValues } from "@diy-accounting-uk/diya-gl/dist/app/lib/cached-values.js";
import { loadDiyaGlData } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-loader.js";
import { monthTabOrder } from "@diy-accounting-uk/diya-gl/dist/app/lib/ltd-layout.js";
import { savePackageZip } from "@diy-accounting-uk/diya-gl/dist/app/lib/product-workbook.js";
import { SUPPORTED_WORKBOOK_LAYOUTS } from "@diy-accounting-uk/diya-gl/dist/app/lib/workbook-layouts.js";
import { buildSheetMap } from "@diy-accounting-uk/diya-gl/dist/app/lib/xlsx-parts.js";

const HUB = "Financialaccounts.xlsx";
const ANY_LAYOUT = SUPPORTED_WORKBOOK_LAYOUTS.find(({ id }) => id === "company-any");

const REPOSITORY = fileURLToPath(new URL("../..", import.meta.url));

/** The package of a fixture book, a Company's by default, as the engine writes it. */
export async function writtenPackage(directory = "fixtures/diya-gl/precision-code-ltd") {
  const { book, lines } = loadDiyaGlData(path.resolve(REPOSITORY, directory));
  const { zip } = await savePackageZip(book, lines, {});
  return Buffer.from(zip);
}

async function withWorkbooks(bytes, isEdited, edit) {
  const zip = await JSZip.loadAsync(bytes);
  for (const name of Object.keys(zip.files).filter((entry) => entry.endsWith(".xlsx") && isEdited(path.basename(entry)))) {
    const workbook = await JSZip.loadAsync(await zip.file(name).async("uint8array"));
    await edit(workbook, path.basename(name));
    zip.file(name, await workbook.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

async function setCell(workbook, sheet, ref, content) {
  const part = (await buildSheetMap(workbook)).get(sheet);
  const xml = await workbook.file(part).async("string");
  const cell = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
  if (!cell.test(xml)) throw new Error(`${sheet} has no cell ${ref}`);
  workbook.file(part, xml.replace(cell, `<c r="${ref}"$1>${content}</c>`));
}

/** The package with its turnover typed over in the accounts, and the accounts worked out again from it. */
export function withTurnoverTypedOver(bytes, turnover) {
  return withWorkbooks(
    bytes,
    (name) => name === HUB,
    async (workbook) => {
      await setCell(workbook, "PubP&L", "F9", `<v>${turnover}</v>`);
      await refreshZipCachedValues(workbook);
    },
  );
}

/** The package with no date on its first sales: five of April's, then five of May's, and so on. */
export function withUndatedSales(bytes, { count = 1 } = {}) {
  return withWorkbooks(
    bytes,
    (name) => name === "Sales.xlsx",
    async (workbook) => {
      const months = monthTabOrder(3);
      for (let sale = 0; sale < count; sale += 1) await setCell(workbook, months[Math.floor(sale / 5)], `A${5 + (sale % 5)}`, "");
    },
  );
}

const EXCEL_DAY_ZERO = Date.UTC(1899, 11, 30);
const serialOf = (isoDay) => (Date.parse(`${isoDay}T00:00:00Z`) - EXCEL_DAY_ZERO) / 86_400_000;

/**
 * The package with the tab names of an "(Any)" one, and its year end where such a package has it.
 * @param {Buffer} bytes - a package with a year end in March
 * @param {{yearEnd?: string|null}} [options] - the year end typed in it, or null for none
 */
export function asAnyPackage(bytes, { yearEnd = "2026-03-31" } = {}) {
  const number = (template, index) => template.replace("{nn}", String(index + 1).padStart(2, "0"));
  const months = monthTabOrder(3);
  const vatTabs = new Map(Object.entries(ANY_LAYOUT.tabs.vat).map(([asSeen, today]) => [today, asSeen]));
  return withWorkbooks(
    bytes,
    (name) => name !== "expensesform.xlsx",
    async (workbook, name) => {
      const monthNames = (template) => new Map(months.map((month, index) => [month, number(template, index)]));
      const inFormulas = new Map([...monthNames(ANY_LAYOUT.tabs.month), ...vatTabs]);
      const onTabs = name === "Payslips.xlsx" ? new Map([...inFormulas, ...monthNames(ANY_LAYOUT.tabs.payslips)]) : inFormulas;
      for (const part of Object.keys(workbook.files).filter((entry) =>
        /^xl\/(workbook\.xml|worksheets\/[^/]+\.xml|externalLinks\/[^/]+\.xml)$/.test(entry),
      )) {
        const xml = await workbook.file(part).async("string");
        const renamed = xml
          .replace(/(<sheet\b[^>]*?\bname=|<sheetName val=)"([^"]*)"/g, (all, before, tab) =>
            onTabs.has(tab) ? `${before}"${onTabs.get(tab)}"` : all,
          )
          .replace(/(\[\d{1,3}\])?\b([A-Za-z0-9]{1,31})!/g, (all, book = "", tab) =>
            onTabs.has(tab) ? `'${book}${onTabs.get(tab)}'!` : all,
          );
        workbook.file(part, renamed);
      }
      if (name === HUB) {
        const [sheet, cell] = ANY_LAYOUT.yearEnd.split("!");
        await setCell(workbook, sheet, cell, yearEnd ? `<v>${serialOf(yearEnd)}</v>` : "");
      }
    },
  );
}
