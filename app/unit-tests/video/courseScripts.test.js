// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/courseScripts.test.js
//
// Each course video teaches the lessons of one course page. videos/fixtures/courses/ holds a copy of
// the sidecar that the spreadsheets site publishes beside its course pages.

import { describe, test, expect } from "vitest";
import fs from "node:fs";
import { fillFromCells, fillScriptFromCells, readWorkbookCell } from "../../../scripts/lib/video/workbookCells.js";
import { captionTextForStep } from "../../../scripts/lib/video/captions.js";
import { readZipEntries, workbookEntries } from "../../../scripts/lib/video/packageZip.js";

const sidecar = JSON.parse(fs.readFileSync("videos/fixtures/courses/bookkeeping.index.json", "utf8"));
const COURSES = [
  { name: "course-h-618-3583", unit: "introduction-to-bookkeeping" },
  { name: "course-k-618-3584", unit: "principles-of-bookkeeping-controls" },
  { name: "course-r-618-3580", unit: "financial-accounting-preparing-financial-statements" },
  { name: "course-y-618-3581", unit: "tax-processes-for-businesses" },
];
const settledCells = ({ cells }) => {
  const range = /^(.+)!([KL])(\d+):\2(\d+)$/.exec(cells);
  if (!range) return [];
  const [, sheet, column, first, last] = range;
  return Array.from({ length: last - first + 1 }, (_, index) => `${sheet}!${column}${Number(first) + index}`);
};
const CELL_PLACEHOLDER = /\{\{[a-z]+:[^{}]+\}\}/g;

describe.each(COURSES)("$name", ({ name, unit }) => {
  const script = JSON.parse(fs.readFileSync(`videos/${name}.json`, "utf8"));
  const filled = fillScriptFromCells(script);
  const page = sidecar.pages.find((each) => each.unit === unit);
  const lessons = sidecar.sections.filter((section) => section.unit === unit);
  const stepsOf = (lesson) => filled.scenes.filter((scene) => scene.lesson === lesson.anchor).flatMap((scene) => scene.steps);

  test("has one chapter for each lesson of the page, in the page's order", () => {
    const shown = script.scenes.filter((scene) => scene.lesson && !scene.offCamera).map(({ lesson, chapter }) => [lesson, chapter]);
    const chapters = shown.filter(([lesson], index) => lesson !== shown[index - 1]?.[0]);
    expect(chapters).toEqual(
      lessons.map(({ anchor, outcome, title }) => [anchor, `Lesson ${outcome}: ${title.split(/learning outcome \d+: /)[1]}`]),
    );
    expect(new Set(shown.map(([, chapter]) => chapter)).size).toBe(lessons.length);
  });

  // A part is cut at its lesson's first step, so a lesson that began on the page before it would open on that page.
  test("each lesson opens its first workbook off camera", () => {
    const first = lessons.map(({ anchor }) => script.scenes.find((scene) => scene.lesson === anchor));
    expect(first.map((scene) => [scene.offCamera, scene.steps[0].action])).toEqual(lessons.map(() => [true, "goto"]));
  });

  test("names the unit it teaches", () => {
    const [opening] = filled.scenes.filter((scene) => !scene.offCamera);
    expect(opening.steps.map(captionTextForStep).join(" ")).toContain(`${page.code}, ${page.title}`);
  });

  test.each(lessons)("$anchor shows the workbook of its sample book and makes the page's entries", (lesson) => {
    const opened = stepsOf(lesson).filter((step) => step.action === "goto");
    const workbook = lesson.sampleBook.replace("cheese-shop-l", "L").replace("-", "");
    expect(new Set(opened.map((step) => new URL(step.url).pathname))).toEqual(new Set([`/${workbook}/`]));

    const typed = stepsOf(lesson)
      .filter((step) => step.action === "sheetType")
      .map((step) => step.text);
    // A payroll entry states its one amount twice: the gross pay, and the account it goes to.
    const entries = lesson.text
      .slice(lesson.text.indexOf("Make each entry below"))
      .replace(/gross pay (£[\d,]+\.\d\d), \1 to /g, "gross pay $1 to ");
    const amounts = [...entries.matchAll(/£([\d,]+\.\d\d)/g)].map((match) => String(Number(match[1].replace(/,/g, ""))));
    expect(amounts.length).toBeGreaterThan(0);
    for (const amount of new Set(amounts)) {
      const stated = amounts.filter((each) => each === amount);
      const entered = typed.filter((text) => text === amount);
      // A sale or a purchase also takes the amount received or paid, and a payslip the net pay: the page states neither.
      expect(entered.length).toBeGreaterThanOrEqual(stated.length);
    }
  });

  test("a caption or a headline types no figure: each one comes from a workbook's cell", () => {
    const typedFigures = script.scenes
      .flatMap((scene) => scene.steps)
      .flatMap((step) => [captionTextForStep(step), step.headline, step.keyWord])
      .filter(Boolean)
      .filter((text) => /[£%]|\d/.test(text.replace(CELL_PLACEHOLDER, "").replace(page.code, "")));
    expect(typedFigures).toEqual([]);
  });

  test("every entry it types comes from a workbook's cell", () => {
    const typed = script.scenes.flatMap((scene) => scene.steps).filter((step) => step.action === "sheetType" && step.text);
    expect(typed.filter((step) => step.text.replace(CELL_PLACEHOLDER, "") !== "")).toEqual([]);
  });
});

// Every other row on these sheets is settled, so a typed row with an empty amount received or paid shows in red.
test.each(COURSES)("$name fills the amount received or paid that it clears, or says that the row is unpaid", ({ name }) => {
  const { scenes } = JSON.parse(fs.readFileSync(`videos/${name}.json`, "utf8"));
  let file;
  let cleared = [];
  for (const { steps, offCamera } of scenes) {
    if (offCamera) {
      file = steps.find((step) => step.action === "goto")?.url ?? file;
      cleared = /(Sales|Purchases)/.test(file ?? "") ? steps.filter((step) => step.action === "sheetClear").flatMap(settledCells) : [];
      continue;
    }
    for (const cell of cleared) {
      const row = new RegExp(`^(\\{\\{.*!)?${cell.replace(/[A-Z]\d+$/, "")}[A-Z]${/\d+$/.exec(cell)[0]}(\\}\\})?$`);
      const typed = steps.some((step) => step.action === "sheetType" && step.text?.endsWith(`!${cell}}}`));
      const saidUnpaid = steps.some((step) => row.test(step.cell ?? step.text ?? "") && /\bow(ed|es)\b|\bnot paid\b/.test(step.caption));
      expect(typed || saidUnpaid, `${file} ${cell}`).toBe(true);
    }
  }
});

test.each([
  ["course-h-618-3583", "L2"],
  ["course-r-618-3580", "L2partnership"],
])("%s enters the till's cash under the code of the column Cash paid into Bank", (name, key) => {
  const script = JSON.parse(fs.readFileSync(`videos/${name}.json`, "utf8"));
  expect(readWorkbookCell(script.workbooks, `${key}/Bank.xlsx!Apr!G3`).string).toBe("Cash paid into Bank");
  const code = fillFromCells(`{{text:${key}/Bank.xlsx!Apr!G5}}`, script.workbooks);
  const amount = fillFromCells(`{{number:${key}/Bank.xlsx!Apr!F8}}`, script.workbooks);
  const takesTheCash = (step, index, steps) => step.text === code && steps[index + 1].text === amount;
  const bank = fillScriptFromCells(script).scenes.find(({ steps }) => steps.some(takesTheCash)).steps;
  const typed = bank.findIndex(takesTheCash);
  expect(`${bank[typed].caption ?? ""} ${bank[typed + 1].caption}`).toContain(`The code ${code} is for cash paid into the bank`);
  expect(bank.some((step) => step.text === "X")).toBe(false);
});

test("the partnership lesson shows the partnership that its page names", () => {
  const { workbooks } = JSON.parse(fs.readFileSync("videos/course-r-618-3580.json", "utf8"));
  const lesson = sidecar.sections.find((section) => section.sampleBook === "cheese-shop-l2-partnership");
  const shown = readWorkbookCell(workbooks, "L2partnership/Financialaccounts.xlsx!Business Details!C5").string;
  expect(lesson.text).toContain(`the sample book cheese-shop-l2-partnership of ${shown},`);
});

test("the journal lesson ends on a trial balance whose debits and credits are equal", () => {
  const script = JSON.parse(fs.readFileSync("videos/course-k-618-3584.json", "utf8"));
  const lines = script.scenes.find((scene) => scene.id === "journal").steps;
  const [, debits, credits] = /\{\{debits:([^}]+)\}\}.*\{\{credits:([^}]+)\}\}/.exec(lines.at(-1).caption);
  expect(debits).toBe(credits);
  expect(fillFromCells(`{{debits:${debits}}}`, script.workbooks)).toBe(fillFromCells(`{{credits:${credits}}}`, script.workbooks));
  const check = readWorkbookCell(script.workbooks, debits.replace(/!([A-Z]+)4:.*$/, "!$191"));
  expect(Number(check.number)).toBe(0);
});

test("the sole trader's sales and purchases are dated in the tax year that the workbook is for", () => {
  const { workbooks } = JSON.parse(fs.readFileSync("videos/course-r-618-3580.json", "utf8"));
  const [firstDay, lastDay] = ["S12", "S18"].map((cell) => Number(readWorkbookCell(workbooks, `L1!Business Details!${cell}`).number));
  const dateIn = (cell) => {
    try {
      return Number(readWorkbookCell(workbooks, cell).number);
    } catch {
      return null;
    }
  };
  const rows = Array.from({ length: 30 }, (_, index) => index + 4);
  const dates = ["Sales", "Purchases"].flatMap((journal) =>
    ["Apr", "Mar"].flatMap((month) => rows.map((row) => dateIn(`L1!${journal}${month}!A${row}`)).filter(Boolean)),
  );
  expect(dates.length).toBeGreaterThan(10);
  expect(dates.filter((date) => date <= firstDay || date >= lastDay)).toEqual([]);
});

// The columns of a pay row that hold a figure, and with them the narrow column S, whose reference would else run over
// the empty cell beside it.
const PAY_COLUMNS = ["M", "N", "O", "P", "Q", "R", "T"];
const payScenes = ["course-r-618-3580", "course-y-618-3581"].flatMap((name) => {
  const { scenes } = JSON.parse(fs.readFileSync(`videos/${name}.json`, "utf8"));
  return scenes
    .map((scene, index) => ({ setup: scenes[index - 1], scene }))
    .filter(({ setup, scene }) => !scene.offCamera && setup?.steps[0].url?.endsWith("?workbook=Payslips.xlsx"))
    .map(({ setup, scene }) => ({ name, id: scene.id, setup: setup.steps, steps: scene.steps }));
});

test("each course that enters a payroll has its pay scenes read", () => {
  expect(payScenes.map(({ id }) => id)).toEqual(["month-end-payroll", "return-payroll", "payroll", "report-payroll"]);
});

test.each(payScenes)("$name $id empties each figure of a person's pay that it then types", ({ setup, steps }) => {
  const typed = steps
    .filter((step) => step.action === "sheetType" && step.text)
    .map((step) => /!([A-Z]+)(\d+)\}\}$/.exec(step.text).slice(1))
    .map(([column, row]) => ({ column, row: Number(row) }));
  const [, first, last] = /!M(\d+):T(\d+)$/.exec(setup.find((step) => step.action === "sheetClear").cells).map(Number);
  const people = Array.from({ length: last - first + 1 }, (_, index) => first + index);
  expect(typed).toEqual(people.flatMap((row) => PAY_COLUMNS.map((column) => ({ column, row }))));
});

// Collabora writes a link to another workbook as a path on its own server, and the formula bar shows the formula of
// the cell that the cursor is on. A crop takes the cursor to its corners.
describe("the cursor of the course R/618/3580", () => {
  const script = JSON.parse(fs.readFileSync("videos/course-r-618-3580.json", "utf8"));
  const partsOf = (key, workbookName) => {
    const bytes = fs.readFileSync(script.workbooks[key]);
    const workbook = workbookName ? workbookEntries(readZipEntries(bytes)).find(({ name }) => name === workbookName).bytes : bytes;
    return new Map(readZipEntries(workbook).map(({ name, bytes: part }) => [name, part.toString("utf8")]));
  };
  const linksIn = (parts, sheet) => {
    const tagWith = (part, element, attribute) =>
      parts
        .get(part)
        .match(new RegExp(`<${element} [^>]*>`, "g"))
        .find((tag) => tag.includes(attribute));
    const [, id] = /r:id="([^"]+)"/.exec(tagWith("xl/workbook.xml", "sheet", `name="${sheet.replaceAll("&", "&amp;")}"`));
    const [, target] = /Target="([^"]+)"/.exec(tagWith("xl/_rels/workbook.xml.rels", "Relationship", `Id="${id}"`));
    const xml = parts.get(`xl/${target.replace(/^\/?(xl\/)?/, "")}`);
    const cells = xml.matchAll(/<c r="([A-Z]+\d+)"[^>]*?(?:\/>|>(.*?)<\/c>)/gs);
    return new Set([...cells].filter(([, , held]) => /<f[^>]*>[^<]*\[\d+\]/.test(held ?? "")).map(([, cell]) => cell));
  };

  test("never rests on a cell that reads another workbook", () => {
    const opened = new Map();
    const shown = [];
    let address;
    for (const { id, offCamera, steps } of script.scenes) {
      for (const step of steps) {
        if (step.action === "goto") address = new URL(step.url);
        if (offCamera) continue;
        const [from, to] = step.crop?.cells.split(":") ?? [];
        const corners = from ? [from, `${from.slice(0, from.lastIndexOf("!") + 1)}${to}`] : [];
        const rest = ["sheetCell", "sheetPoint"].includes(step.action) ? [step.cell] : [];
        for (const reference of [...rest, ...corners]) {
          const [, sheet, cell] = /^(.+)!([A-Z]+\d+)$/.exec(reference);
          const key = address.pathname.replaceAll("/", "");
          const name = address.searchParams.get("workbook");
          const at = `${key}/${name}`;
          if (!opened.has(at)) opened.set(at, { parts: partsOf(key, name), sheets: new Map() });
          const { parts, sheets } = opened.get(at);
          if (!sheets.has(sheet)) sheets.set(sheet, linksIn(parts, sheet));
          shown.push({ where: `${id} ${at} ${reference}`, linked: sheets.get(sheet).has(cell) });
        }
      }
    }
    expect([...opened.values()].some(({ sheets }) => [...sheets.values()].some((links) => links.size > 0))).toBe(true);
    expect(shown.filter(({ linked }) => linked).map(({ where }) => where)).toEqual([]);
  });
});
