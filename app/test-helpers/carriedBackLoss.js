// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/test-helpers/carriedBackLoss.js
// The loss that return 2 of a long period of account carries back into return 1, as the computations of each return name it.

const amountIn = (pattern, document) => {
  const match = pattern.exec(document);
  return match ? Number(match[1].replaceAll(",", "")) : undefined;
};

/** What return 1's computations say of the loss: its amount, and the accounting period that made it. */
export function lossReceived(computationsIxbrl) {
  const period = /Loss carried back to this period: trading loss of the accounting period ([^,]+),/.exec(computationsIxbrl)?.[1];
  return { period, amount: amountIn(/, ([\d,]+) set against total profits in box 275\. Box 280 is ticked\./, computationsIxbrl) };
}

/** The amount that return 2's computations carry back. */
export function lossGiven(computationsIxbrl) {
  return amountIn(/Carry-back claim: [^<]*, loss ([\d,]+), Corporation Tax that/, computationsIxbrl);
}
