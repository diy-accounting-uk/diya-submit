// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/file-questions.js
// What a page that opens a file asks before there is a book: which copy to read, where a zip has a workbook or the whole
// package twice, and the year end. One question can follow another, so each answer goes with the ones before it.

import { askWhichCopy, secondCopyQuestionOf } from "./second-copy-question.js";
import { askYearEnd, yearEndQuestionOf } from "./year-end-question.js";

const ASKERS = { "year-end": askYearEnd, "second-copy": askWhichCopy };

/**
 * Asks what the read of a file left open, and moves the focus to the question.
 * @param {Error} error - what readWithYearEnd threw
 * @param {object} page
 * @param {HTMLElement} page.line - the line that shows the question
 * @param {HTMLElement} page.chooser - what chooses a file; it takes the focus where no copy can be picked
 * @param {{yearEnd?: string, use?: string[]}} [page.answers] - the answers before this question
 * @param {(answers: {yearEnd?: string, use?: string[], question: object}) => void} page.readAgain
 * @returns {boolean} whether the error asks something
 */
export function askAboutFile(error, { line, chooser, answers, readAgain }) {
  const question = error.question ?? yearEndQuestionOf(error) ?? secondCopyQuestionOf(error);
  if (!question) return false;
  ASKERS[question.kind](line, question, (given) => readAgain({ ...answers, ...given }));
  (line.querySelector("input") ?? chooser).focus();
  return true;
}
