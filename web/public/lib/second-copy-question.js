// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/second-copy-question.js
// A zip that has a workbook twice, or the whole package twice, fills nothing until the person says which one is right. The
// page shows what the diya-gl package says of each copy, and reads the zip again with the name that the person picked. It
// never says that a copy is the right one.

import { siteText } from "./engine-words.js";
import { longDateText } from "./long-period.js";
import { ask } from "./records-questions.js";
import { MOST_LINES } from "./ten-lines.js";

// The names of the engine's errors for a zip with a copy to choose, and for a choice that it does not take.
const QUESTION = "SecondCopyError";
export const COPY_NOT_USABLE = "CopyNotUsableError";

const EVERY_FIGURE = "every figure";
const OUTSIDE_THE_PACKAGE = /^The accounts read figures from "([^"]*)", which is no file of the package\./;
const COPIES_OF_A_FILE = / copies of (.+?\.xlsx)[,.]/;
const IN_FOLDERS = /packages, each in a folder\./;

const pounds = (amount) => amount.toLocaleString("en-GB", { style: "currency", currency: "GBP" });

const PROBLEMS = {
  "is in another layout, which cannot be read with this package": (name) =>
    siteText("workbook.copy-other-layout", "“{name}” cannot be used: it is in another layout, which does not go with this package.", {
      name,
    }),
  "does not open, because it has a password or is damaged": (name) =>
    siteText("workbook.copy-does-not-open", "“{name}” cannot be used: it does not open, because it has a password or is damaged.", {
      name,
    }),
};

function entriesInWords({ count, total }) {
  if (count === 0) return siteText("workbook.copy-no-entries", "no entries");
  const values = { count: count.toLocaleString("en-GB"), total: pounds(total) };
  return count === 1
    ? siteText("workbook.copy-one-entry", "1 entry that comes to {total}", values)
    : siteText("workbook.copy-entries", "{count} entries that come to {total}", values);
}

function readByInWords(readBy) {
  if (readBy === EVERY_FIGURE) return siteText("workbook.copy-every-figure", "the accounts read every figure from it");
  const tabs = readBy
    .replaceAll(" to ", ` ${siteText("workbook.copy-tabs-to", "to")} `)
    .replaceAll(" and ", ` ${siteText("workbook.copy-tabs-and", "and")} `);
  return siteText("workbook.copy-some-figures", "the accounts read {tabs} from it", { tabs });
}

function copyInWords({ name, saved, entries, readBy }) {
  return [
    `“${name}”`,
    saved && siteText("workbook.copy-saved", "last saved {day}", { day: longDateText(saved) }),
    entries && entriesInWords(entries),
    readBy && readByInWords(readBy),
  ]
    .filter(Boolean)
    .join(", ");
}

function introOf(message, copies) {
  const [, outside] = OUTSIDE_THE_PACKAGE.exec(message) ?? [];
  if (outside) {
    return siteText(
      "workbook.copy-outside",
      "The accounts read figures from “{file}”, which is no file of the package. Put its entries in a file of the package and load the zip again, or read the package without it.",
      { file: outside },
    );
  }
  const count = copies.length;
  const [, file] = COPIES_OF_A_FILE.exec(message) ?? [];
  if (!file) {
    return IN_FOLDERS.test(message)
      ? siteText("workbook.copy-folders", "This zip has {count} packages, each in a folder.", { count })
      : siteText("workbook.copy-workbooks", "This zip has {count} of our workbooks.", { count });
  }
  const isShared = copies.some(({ readBy }) => readBy && readBy !== EVERY_FIGURE);
  return isShared
    ? siteText(
        "workbook.copy-shared",
        "This zip has {count} copies of {file}, and the accounts read some months from each. Put the entries of both in one file and load the zip again, or choose the one to read.",
        { count, file },
      )
    : siteText("workbook.copy-of-file", "This zip has {count} copies of {file}.", { count, file });
}

/**
 * The question of an error that the read of a zip gave, or null when the error asks for no copy.
 * @param {Error & {copies?: object[], answered?: string[]}} error
 * @returns {{kind: "second-copy", words: string, copies: object[], answered: string[], problem?: string}|null}
 */
export function secondCopyQuestionOf({ name, message, copies, answered }) {
  return name === QUESTION ? { kind: "second-copy", words: message, copies, answered } : null;
}

/** Why the copy that the person picked was not used, where the file changed after the question. */
export const copyNotUsedText = () => siteText("workbook.copy-not-used", "That copy cannot be read with this package. Choose another one.");

/**
 * Asks in a line of the page.
 * @param {HTMLElement} line - the line, which the page's next status replaces
 * @param {{words: string, copies: object[], answered: string[], problem?: string}} question
 * @param {(answers: {use: string[], question: object}) => void} answer - takes the names of the copies to read
 */
export function askWhichCopy(line, question, answer) {
  const { words, copies, answered, problem } = question;
  const give = (name) => void answer({ use: [...answered, name], question: { ...question, problem: undefined } });
  const paragraph = (text) => Object.assign(document.createElement("p"), { textContent: text });
  const isOutside = OUTSIDE_THE_PACKAGE.test(words);
  const usable = copies.filter((copy) => !copy.problem);
  const unusable = copies.filter((copy) => copy.problem).map((copy) => PROBLEMS[copy.problem](copy.name));
  // The intro, the question and the line for the rest stand beside the copies.
  const shown = usable.slice(0, MOST_LINES - 3 - unusable.length);
  const rest = usable.length - shown.length;
  const choices = shown.map((copy) => [
    copy.name,
    isOutside ? siteText("workbook.copy-without", "Read the package without it") : copyInWords(copy),
  ]);

  const intro = [introOf(words, copies), ...unusable].map(paragraph);
  if (rest > 0) {
    intro.push(
      paragraph(
        siteText("workbook.copy-more", "{count} more are in the zip. Take out the ones that you do not need, and load it again.", {
          count: rest,
        }),
      ),
    );
  }
  intro[0].id = "recordsQuestionIntro";

  const container = Object.assign(document.createElement("div"), { className: "records-question" });
  if (usable.length === 0) {
    const next = siteText("workbook.copy-none-usable", "Put a copy that can be read in the zip, and load it again.");
    container.append(...intro, paragraph(next));
    line.replaceChildren(container);
    globalThis.handoffArrival?.bringIntoView(line);
    return;
  }
  ask(
    container,
    {
      intro,
      legend: isOutside
        ? siteText("workbook.copy-ask-outside", "How do you want to go on?")
        : siteText("workbook.copy-ask", "Which one is right?"),
      problem,
      choices,
    },
    Object.fromEntries(choices.map(([name]) => [name, () => give(name)])),
  );
  line.replaceChildren(container);
  if (problem) container.querySelector("input").focus({ preventScroll: true });
  globalThis.handoffArrival?.bringIntoView(line);
}
