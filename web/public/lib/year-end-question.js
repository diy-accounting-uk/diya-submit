// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/year-end-question.js
// When the year end in a workbook is not the one that its entries are dated in, the page asks the person, and reads the file
// again with the answer. The diya-gl package decides whether an answer fits the entries. It gives its words in English, so
// each of its sentences has its text here too.

import { siteText, textFor } from "./engine-words.js";
import { longDateText } from "./long-period.js";
import { ask } from "./records-questions.js";
import { COPY_NOT_USABLE, copyNotUsedText } from "./second-copy-question.js";

const QUESTIONS = [
  (siteText, values) =>
    siteText(
      "workbook.year-end-differs",
      "This workbook has a year end of {stated}, but the dates of its entries are those of a year to {suggested}.",
      values,
    ),
  (siteText, values) =>
    siteText(
      "workbook.year-end-missing",
      "This workbook has no year end. The dates of its entries are those of a year to {suggested}.",
      values,
    ),
  (siteText, values) =>
    siteText(
      "workbook.year-end-no-dates",
      "This workbook has a year end of {stated}, and none of its entries has a date that we can read.",
      values,
    ),
  (siteText, values) =>
    siteText("workbook.year-end-in-month", "This workbook has a year end of {stated}, but a Company package runs in whole months.", values),
];
const REFUSALS = [
  (siteText, values) =>
    siteText(
      "workbook.year-end-refused",
      "The entries are dated {first} to {last}, so they do not fit a year to {given}. Choose the year end again, or correct the dates in the workbook.",
      values,
    ),
  (siteText, values) =>
    siteText(
      "workbook.year-end-refused-one-day",
      "The entries are dated {first}, so they do not fit a year to {given}. Choose the year end again, or correct the dates in the workbook.",
      values,
    ),
  (siteText, values) =>
    siteText(
      "workbook.year-end-refused-in-month",
      "A Company package runs in whole months, so its year does not end on {given}. Choose the year end again, such as {suggested}.",
      values,
    ),
];
const LAST_QUESTION = / (?:Which year end is right|What is the year end)\?$/;

/**
 * The question of an error that the read of a workbook gave, or null when the error asks for no year end. The books bundle
 * does not export the error, so it is known by its name.
 * @param {Error & {stated?: string|null, suggested?: string}} error
 * @returns {{kind: "year-end", words: string, stated: string|null, suggested: string, problem?: string}|null}
 */
export function yearEndQuestionOf({ name, message, stated, suggested, question }) {
  if (question?.kind === "year-end") return question;
  return name === "YearEndQuestionError" ? { kind: "year-end", words: message, stated, suggested } : null;
}

// The answers that the package does not take, by the name of the error that says so, with the reason in the page's words.
const NOT_TAKEN = {
  YearEndNotUsableError: ({ message }) => textFor(REFUSALS, message) ?? message,
  [COPY_NOT_USABLE]: copyNotUsedText,
};

/**
 * Reads a file, with what the person answered when there is an answer. An answer that the package refuses is asked for
 * again, with its reason.
 * @param {() => Promise<object>} read
 * @param {{yearEnd?: string, use?: string[], question?: object}} [answers] - the answers, and the question that the last one answers
 */
export async function readWithYearEnd(read, { question } = {}) {
  try {
    return await read();
  } catch (error) {
    const reasonOf = question && NOT_TAKEN[error.name];
    if (!reasonOf) throw error;
    throw Object.assign(new Error(error.message), { question: { ...question, problem: reasonOf(error) } });
  }
}

/**
 * Asks in a line of the page.
 * @param {HTMLElement} line - the line, which the page's next status replaces
 * @param {{words: string, stated: string|null, suggested: string, problem?: string}} question - stated: the year end in the
 *   workbook, when it can be an answer; problem: why the answer before this one was not used
 * @param {(answers: {yearEnd: string, question: object}) => void} answer - takes the year end as YYYY-MM-DD
 */
export function askYearEnd(line, question, answer) {
  const { words, stated, suggested, problem } = question;
  const give = (yearEnd) => void answer({ yearEnd, question: { ...question, problem: undefined } });
  const intro = document.createElement("p");
  intro.id = "recordsQuestionIntro";
  const saidByPackage = words.replace(LAST_QUESTION, "");
  const inWords = textFor(QUESTIONS, saidByPackage);
  intro.textContent = inWords ?? saidByPackage;
  if (inWords === null) intro.lang = "en";

  const other = document.createElement("input");
  Object.assign(other, { type: "date", id: "yearEndOther", name: "yearEndOther" });
  other.setAttribute("aria-describedby", "recordsQuestionProblem");
  const label = document.createElement("label");
  label.htmlFor = other.id;
  label.textContent = siteText("workbook.year-end-other-date", "The year end");
  const otherGroup = document.createElement("div");
  otherGroup.className = "form-group";
  otherGroup.hidden = true;
  otherGroup.append(label, other);

  const container = document.createElement("div");
  container.className = "records-question";
  const days = [suggested, stated].filter((day, index, all) => day && all.indexOf(day) === index);
  ask(
    container,
    {
      intro: [intro],
      legend: stated
        ? siteText("workbook.year-end-ask", "Which year end is right?")
        : siteText("workbook.year-end-ask-any", "What is the year end?"),
      problem,
      choices: [...days.map((day) => [day, longDateText(day)]), ["other", siteText("workbook.year-end-other", "Another year end")]],
    },
    {
      ...Object.fromEntries(days.map((day) => [day, () => give(day)])),
      other: () => (other.value ? give(other.value) : siteText("workbook.year-end-needed", "Enter the whole date, such as 31 March 2026.")),
    },
  );
  const answers = container.querySelector("fieldset");
  answers.append(otherGroup);
  answers.addEventListener("change", () => {
    otherGroup.hidden = answers.querySelector("input:checked")?.value !== "other";
  });
  line.replaceChildren(container);
  if (problem) container.querySelector("input").focus({ preventScroll: true });
  globalThis.handoffArrival?.bringIntoView(line);
}
