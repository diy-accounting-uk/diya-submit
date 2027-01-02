// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/vat-card-questions.js
// The books card's part in the questions that a VAT return (lib/vat-whole-return.js) or a quarterly update
// (lib/self-employment-fill.js) leaves open: it holds the open question, gives it to the page to ask, and goes on with the fill when the person answers. The page shows
// it through the card's hooks: onFillWaits() takes the figures before it out, and onQuestion(question, { answer, chooseFile })
// shows the question, or takes it away when question is null. The year end of a workbook is the question of every form, so
// the card asks it in its own line, and the answer reads the file again.

import { otherFileAnswer, sha256OfOne } from "./vat-fill.js";
import { withCopiesOf } from "./file-questions.js";
import { askWhichCopy } from "./second-copy-question.js";
import { askYearEnd } from "./year-end-question.js";

// The questions that the read of a file asks in the card's own line, before there is a book.
const ASKED_OF_A_FILE = { "year-end": askYearEnd, "second-copy": askWhichCopy };

// page-chrome.js gives the text in the chosen language; without it the English stands.
function siteText(id, english, values) {
  if (window.siteText) return window.siteText(id, english, values);
  return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
}

/**
 * @param {object} card
 * @param {HTMLElement} card.section - the card, which takes the file input for a second file
 * @param {string} card.accept - the files that the card reads
 * @param {{onFillWaits?: () => void, onQuestion?: (question: object|null, act?: object) => void}} card.hooks
 * @param {object} card.page - the form's helpers, as lib/vat-fill.js takes them
 * @param {[string, string]} card.periodFields - the ids of the form's start and end of the period
 * @param {(files: File[], answers: {yearEnd?: string, use?: string[], question: object}) => Promise<void>} card.readAgain - reads files that the person chose
 * @param {(answers: object) => Promise<void>} card.fillAgain - fills from the book that the card holds
 * @param {(handoff: object, keptFragment: object, answers: object) => Promise<void>} card.fillFromHandoff
 */
export function questionsOfCard(card) {
  const { section, hooks, page, statusLine } = card;
  // What the open question is about, and how the fill goes on with an answer; null while nothing is asked.
  let asked = null;

  const otherFileInput = document.createElement("input");
  Object.assign(otherFileInput, { type: "file", id: "booksImportOtherFile", accept: card.accept, hidden: true, tabIndex: -1 });
  otherFileInput.addEventListener("change", takeOtherFile);
  section.append(otherFileInput);

  const actions = { answer, chooseFile: () => otherFileInput.click() };

  /** Takes the open question away, because the card has something else to say. */
  function close() {
    if (!asked) return;
    // A link waits in the page's storage while its question is open, so that a page that loads again asks again.
    if (asked.handoff) sessionStorage.removeItem(window.handoffArrival.HANDOFF_KEY);
    asked = null;
    hooks.onQuestion?.(null);
  }

  /**
   * Asks what a refused fill needs to know.
   * @param {{message: string, question: object}} refusal
   * @param {{files?: File[], handoff?: object, keptFragment?: object, answers?: object}} fill - what was read or filling, and the
   *   answers before this one
   */
  function ask({ message, question }, { files, handoff, keptFragment, answers }) {
    hooks.onFillWaits?.();
    if (ASKED_OF_A_FILE[question.kind]) {
      card.say("");
      statusLine.dataset.nothingFilled = "true";
      ASKED_OF_A_FILE[question.kind](statusLine, question, (given) =>
        card.readAgain(files, { ...withCopiesOf(question, answers), ...given }),
      );
      // The file is read for some seconds, so the focus stays where the person went on to another field. An answer takes its
      // question with it, and the focus falls to the page.
      if (section.contains(document.activeElement) || document.activeElement === document.body)
        statusLine.querySelector("input")?.focus({ preventScroll: true });
      return;
    }
    card.say(message);
    statusLine.dataset.nothingFilled = "true";
    asked = { question, handoff, keptFragment, answers: { ...answers, ...question.period } };
    if (handoff) sessionStorage.setItem(window.handoffArrival.HANDOFF_KEY, JSON.stringify(keptFragment));
    hooks.onQuestion?.(question, actions);
  }

  function answer(given) {
    if (!asked || card.isWorking()) return undefined;
    const { handoff, keptFragment } = asked;
    const answers = { ...asked.answers, ...given };
    return handoff ? card.fillFromHandoff(handoff, keptFragment, answers) : card.fillAgain(answers);
  }

  /** Takes the question of a link away when the form's period is no longer the question's. */
  function leaveOtherPeriod() {
    if (!asked?.handoff) return;
    const { periodStart, periodEnd } = asked.question.period;
    const isOther = (id, day) => document.getElementById(id) && page.fieldValue(id) !== day;
    const [start, end] = card.periodFields;
    if (isOther(start, periodStart) || isOther(end, periodEnd)) card.say("");
  }

  async function takeOtherFile() {
    const [file] = otherFileInput.files;
    otherFileInput.value = "";
    if (!file || !asked || card.isWorking()) return;
    const open = asked;
    card.startWork();
    let other;
    let problem = "";
    try {
      const [bundle, { source }, fileSha256] = await Promise.all([card.loadBundle(), card.readFile(file), sha256OfOne([file])]);
      other = await otherFileAnswer({ bundle, source, fileName: file.name, fileSha256 }, open.question.period, page);
    } catch (error) {
      problem = siteText("widget.books-could-not-import", "Could not import {file}. {reason}. Nothing filled.", {
        file: file.name,
        reason: page.withoutFinalStop(error.message).replace(/^./, (first) => first.toUpperCase()),
      });
    } finally {
      card.endWork();
    }
    if (asked !== open) return;
    if (problem) hooks.onQuestion?.({ ...open.question, problem }, actions);
    else await answer({ other });
  }

  return { ask, close, leaveOtherPeriod };
}
