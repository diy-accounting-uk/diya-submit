// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/ten-lines.js
// A list in a message has ten lines at the most, and the last of a longer one counts the rest.

import { siteText } from "./engine-words.js";

export const MOST_LINES = 10;

/**
 * @template T
 * @param {T[]} lines
 * @param {(text: string) => T} counted - makes the line that counts the rest
 * @returns {T[]}
 */
export function tenLines(lines, counted = (text) => text) {
  if (lines.length <= MOST_LINES) return lines;
  const shown = lines.slice(0, MOST_LINES - 1);
  return [...shown, counted(siteText("workbook.more", "and {count} more", { count: lines.length - shown.length }))];
}
