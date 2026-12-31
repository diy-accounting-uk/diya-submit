// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// Actions whose handler resolves a real target and moves the pointer to it (actions.js's
// pointAndReturnRect) — the only ones that can hand a headline its target's actual box through
// ctx.onTargetRect.
export const TARGET_RECT_ACTIONS = new Set([
  "click",
  "point",
  "type",
  "fill",
  "select",
  "dropFile",
  "highlight",
  "picture",
  "sheetCell",
  "sheetType",
  "sheetPoint",
  "sheetSave",
]);

// Actions that wait for an answer. Their caption and headline describe the answer.
export const ANSWER_ACTIONS = new Set(["await", "companiesHouseAskAgain"]);

// Actions that walk the pages on which another site asks for permission.
export const AUTHORISE_ACTIONS = new Set(["hmrcAuthorise", "companiesHouseAuthorise"]);

// Actions whose caption describes a page that they come to on their way: it is spoken when that page shows.
export const CAPTION_ON_THE_WAY_ACTIONS = new Set(["companiesHouseAuthorise"]);

// When a step's headline goes up:
// - "target": once the action's target box is known (TARGET_RECT_ACTIONS);
// - "after": once the action is done, against no target. A scroll moves the page under the tag,
//   so a tag placed before it lands on whatever the scroll brings up, and an answer is not named
//   before it is on the page;
// - "never": an authorisation runs on another site's pages, which the tag would cover. Its headline
//   titles the step in the guide, and its caption says it in the video;
// - "navigation": a goto's headline waits for the new document;
// - "before": every other action, against no target.
export function headlineMoment(action) {
  if (TARGET_RECT_ACTIONS.has(action)) return "target";
  if (AUTHORISE_ACTIONS.has(action)) return "never";
  if (action === "scroll" || ANSWER_ACTIONS.has(action)) return "after";
  if (action === "goto") return "navigation";
  return "before";
}
