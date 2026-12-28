// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/welsh-mutation.js
// The soft mutation of a Welsh phrase's first letter, for a phrase of the catalogue that follows "gallwch".

const SOFT_MUTATIONS = [
  ["ll", "l"],
  ["rh", "r"],
  ["c", "g"],
  ["p", "b"],
  ["t", "d"],
  ["g", ""],
  ["b", "f"],
  ["d", "dd"],
  ["m", "f"],
];

/** The phrase as it reads after "gallwch": "cyflwyno Ffurflenni TAW" becomes "gyflwyno Ffurflenni TAW". */
export function softMutation(phrase) {
  const mutation = SOFT_MUTATIONS.find(([radical]) => phrase.startsWith(radical));
  return mutation ? mutation[1] + phrase.slice(mutation[0].length) : phrase;
}
