// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// register-differences.js -- what the diya-gl package says by a code of a book built from the register, with the English
// sentence of the code beside it for the assistant, from the table that the pages read.

import { differenceSentence, unreadableSentence } from "../../web/public/lib/register-sentences.js";

/**
 * The differences between the register and the book, each with its sentence as text, the name that the diya-gl tools give it.
 * @param {Array<{code: string, values: Object}>} differences
 * @returns {Array<{code: string, values: Object, text: string}>}
 */
export function differencesWithSentences(differences) {
  return differences.map((difference) => ({ ...difference, text: differenceSentence(difference) }));
}

/**
 * Why the last filed accounts gave no figures: the sentence of the package's code, or what the read of the document answered.
 * @param {Error} error
 * @returns {string}
 */
export function unreadReason(error) {
  return error.name === "IxbrlError" ? unreadableSentence(error) : error.message;
}
