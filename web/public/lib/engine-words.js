// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/engine-words.js
// The diya-gl package answers in English. A page that has its own text for a sentence of the package finds it here by the
// English, with the values in it, and says it in the reader's language.

import { longDateText } from "./long-period.js";

// page-chrome.js gives the text in the reader's language; without it the English stands.
export function siteText(id, english, values) {
  if (globalThis.siteText) return globalThis.siteText(id, english, values);
  return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
}

// The English of a text as a pattern, with a group for each value that it takes.
function englishPattern(textOf) {
  const literal = textOf((id, english) => english).replace(/[.*+?^$()|[\]\\]/g, "\\$&");
  return new RegExp(`^${literal.replace(/\{([A-Za-z]+)\}/g, "(?<$1>.+?)")}$`);
}

const ENGLISH_DATE = /^\d{1,2} [A-Z][a-z]+ \d{4}$/;
function inReadersLanguage(value) {
  if (!ENGLISH_DATE.test(value)) return value;
  return longDateText(new Date(`${value} UTC`).toISOString().slice(0, 10));
}

/**
 * The page's text for a sentence of the package, or null when it has none.
 * @param {Array<(siteText: Function, values?: object) => string>} list - each says one text by the function that it is given:
 *   the page's siteText, or one that gives the English for its pattern
 * @param {string} english - quotes are matched whichever way they are written
 * @returns {string|null}
 */
export function textFor(list, english) {
  const quoted = english.replace(/"([^"]*)"/g, "“$1”");
  for (const textOf of list) {
    const match = englishPattern(textOf).exec(quoted);
    if (match) return textOf(siteText, Object.fromEntries(Object.entries({ ...match.groups }).map(([k, v]) => [k, inReadersLanguage(v)])));
  }
  return null;
}
