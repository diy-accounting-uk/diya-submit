// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/file-questions.js
// What a page that opens a file asks before there is a book: which copy to read, where a zip has a workbook or the whole
// package twice, and the year end. One question can follow another, so each answer goes with the ones before it.

import { siteText } from "./engine-words.js";
import { askWhichCopy, secondCopyQuestionOf } from "./second-copy-question.js";
import { tenLines } from "./ten-lines.js";
import { askYearEnd, yearEndQuestionOf } from "./year-end-question.js";

const ASKERS = { "year-end": askYearEnd, "second-copy": askWhichCopy };

/**
 * The answers before a question, with the name of each copy that it shows beside those of the questions before it.
 * @param {{copies?: {name: string}[]}} question
 * @param {{copies?: string[]}} [answers]
 */
export function withCopiesOf(question, answers) {
  return { ...answers, copies: [...new Set([...(answers?.copies ?? []), ...(question.copies ?? []).map(({ name }) => name)])] };
}

/**
 * Asks what the read of a file left open, and moves the focus to the question.
 * @param {Error} error - what readWithYearEnd threw
 * @param {object} page
 * @param {HTMLElement} page.line - the line that shows the question
 * @param {HTMLElement} page.chooser - what chooses a file; it takes the focus where no copy can be picked
 * @param {{yearEnd?: string, use?: string[], copies?: string[]}} [page.answers] - the answers before this question; copies names
 *   each copy that a question before this one showed
 * @param {(answers: {yearEnd?: string, use?: string[], copies: string[], question: object}) => void} page.readAgain
 * @returns {boolean} whether the error asks something
 */
export function askAboutFile(error, { line, chooser, answers, readAgain }) {
  const question = error.question ?? yearEndQuestionOf(error) ?? secondCopyQuestionOf(error);
  if (!question) return false;
  ASKERS[question.kind](line, question, (given) => readAgain({ ...withCopiesOf(question, answers), ...given }));
  (line.querySelector("input") ?? chooser).focus();
  return true;
}

/**
 * Names the copies that the person did not pick, or gives an empty text when there is none.
 * @param {{use?: string[], copies?: string[]}} [answers]
 * @returns {string}
 */
export function notUsedText({ use = [], copies = [] } = {}) {
  const others = copies.filter((name) => !use.includes(name));
  if (others.length === 0) return "";
  const files = tenLines(others.map((name) => `“${name}”`)).join(", ");
  return others.length === 1
    ? siteText("workbook.not-used-one", "{files} was not used, because you chose another copy.", { files })
    : siteText("workbook.not-used", "These were not used, because you chose another copy: {files}.", { files });
}
