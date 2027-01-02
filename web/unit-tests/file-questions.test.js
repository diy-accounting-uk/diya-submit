// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @vitest-environment happy-dom

// web/unit-tests/file-questions.test.js
// What a page keeps of the answers about a file, and what it says of the copies that the person did not pick.

import { afterEach, expect, test, vi } from "vitest";
import { SecondCopyError } from "@diy-accounting-uk/diya-gl/dist/app/lib/second-copies.js";
import { askAboutFile, notUsedText } from "../public/lib/file-questions.js";

afterEach(() => vi.unstubAllGlobals());

const copiesOf = (file, names, answered) =>
  new SecondCopyError(
    `This zip has two copies of ${file}. Which one is right?`,
    names.map((name) => ({ name, saved: null, entries: null, problem: null, readBy: null })),
    answered,
  );

function answerTo(error, answers, index) {
  document.body.innerHTML = `<div id="line"></div><button id="chooser"></button>`;
  const line = document.getElementById("line");
  const readAgain = vi.fn();
  askAboutFile(error, { line, chooser: document.getElementById("chooser"), answers, readAgain });
  line.querySelectorAll("input")[index].checked = true;
  line.querySelector("button").click();
  return readAgain.mock.calls[0][0];
}

test("the copies that were not picked are named after each question, and a later answer keeps them", () => {
  const first = answerTo(copiesOf("Sales.xlsx", ["Sales.xlsx", "Sales(1).xlsx"], []), undefined, 0);
  expect(notUsedText(first)).toBe("“Sales(1).xlsx” was not used, because you chose another copy.");
  const second = answerTo(copiesOf("Purchases.xlsx", ["Purchases.xlsx", "Purchases(1).xlsx"], ["Sales.xlsx"]), first, 1);
  expect(second.use).toEqual(["Sales.xlsx", "Purchases(1).xlsx"]);
  const yearEnd = Object.assign(new Error("This workbook has no year end."), { name: "YearEndQuestionError", stated: null });
  const third = answerTo(Object.assign(yearEnd, { suggested: "2026-03-31" }), second, 0);
  expect(third).toMatchObject({ yearEnd: "2026-03-31", use: second.use });
  expect(notUsedText(third)).toBe("These were not used, because you chose another copy: “Sales(1).xlsx”, “Purchases.xlsx”.");
});

test("names ten at the most, and nothing where no copy was asked about", () => {
  const copies = Array.from({ length: 14 }, (_, index) => `${index}.xlsx`);
  expect(notUsedText({ copies, use: ["0.xlsx"] })).toMatch(/“9\.xlsx”, and 4 more\.$/);
  expect(notUsedText()).toBe("");
  expect(notUsedText({ yearEnd: "2026-03-31", copies: [] })).toBe("");
});
