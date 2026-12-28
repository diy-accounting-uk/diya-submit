// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/lib/video/headlinePlacement.js
//
// Pure placement arithmetic for the burned-in headline tag (design: VID3). No DOM, no
// Playwright — overlay.js calls this in Node, where the target's real bounding box is known,
// and sends the finished box position down to overlay-runtime.js, which only ever renders it.
// Keeping the math here (rather than inside the browser-side runtime, a self-contained IIFE with
// no imports) is what lets it run under vitest with no browser at all.
//
// All coordinates are CSS pixels relative to the viewport, the same units Playwright's
// boundingBox() and the overlay's `position:fixed` root already use — never device pixels, so
// the placement is identical at devicePixelRatio 1 or 2.

export const DEFAULT_HEADLINE_CONFIG = {
  maxWidth: 680, // the tag's assumed width for clearing viewport edges; the tag itself shrinks to its text
  height: 64, // one line at the headline's font/line-height plus padding and border
  gapPx: 22, // clearance kept between the tag and the target's box
  marginPx: 28, // minimum clearance kept between the tag and any viewport edge
  defaultTop: 132, // below the chapter label, for a step with no target of its own
};

// The step between the heights a portrait tag tries when above and below both hide content.
const PORTRAIT_SCAN_STEP_PX = 4;

// overlay-runtime.js draws the chapter label 24px from the top, about 40px tall.
const CHAPTER_LABEL_BOTTOM = 64;

// The least room kept on each side of a tag that nearly fills the margin left of the page.
const TIGHT_MARGIN_GAP_PX = 12;

// Where a tag of this width is centred in the margin that ends at contentLeft, or null when it does not fit.
function marginCenterX(contentLeft, tagWidth, { gapPx, marginPx }) {
  if (contentLeft - gapPx - marginPx >= tagWidth) return contentLeft - gapPx - tagWidth / 2;
  return contentLeft - 2 * TIGHT_MARGIN_GAP_PX >= tagWidth ? contentLeft / 2 : null;
}

function overlapArea(a, b) {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

// The tag for a spreadsheet cell stands under the rows that hold data, near the cell's column, so it
// covers neither the sheet's headings nor the cell's row. sheet: {top, bottom, inkRows} in CSS px,
// inkRows holding for each pixel row from top how much is drawn on it. A sheet with data down to its
// foot has the tag under the cell, where it hides least.
function placeOnSheet(cell, viewport, { width, height, gapPx, marginPx }, { top: gridTop, bottom: gridBottom, inkRows }) {
  const half = width / 2;
  const centerX = Math.min(Math.max(cell.left + cell.width / 2, marginPx + half), viewport.width - marginPx - half);
  const at = (top) => ({ anchor: "sheet", centerX, top, maxWidth: width, height });
  const underCell = cell.top + cell.height + gapPx;
  const lowest = Math.min(gridBottom, viewport.height - marginPx) - height;
  const underData = gridTop + inkRows.findLastIndex((ink) => ink > 0) + 1 + gapPx;
  if (Math.max(underCell, underData) <= lowest) return at(Math.max(underCell, underData));
  if (underCell > lowest) return at(cell.top - gapPx - height);
  const inkUnder = (top) => inkRows.slice(Math.round(top - gridTop), Math.round(top - gridTop + height)).reduce((sum, ink) => sum + ink, 0);
  let best = underCell;
  for (let top = underCell + 1; top <= lowest; top++) if (inkUnder(top) < inkUnder(best)) best = top;
  return at(best);
}

// rect: {left, top, width, height} in CSS px, or null for a step with no target (e.g. login,
// consent, a bare caption step). viewport: {width, height} in CSS px, from the script's own
// "viewport" field. obstacles: boxes of page content a tag would hide, each
// {left, top, width, height, weight}; of the two sides that clear the target, the tag takes the
// one that hides less weighted area. config.width is the tag's expected width, used only to
// score overlap. Returns {anchor, centerX, top, maxWidth, height}: anchor is "above", "below",
// "beside", "margin", "right" or "default"; centerX/top are where the runtime centers and positions the tag.
// beside: always place the tag in the margin left of the target, level with it, when the margin
// is wide enough, or in the margin left of the page when that place hides content. Without it the
// tag still goes there when above or below would hide page content and the margin hides none.
// The margin left of the page's content, level with the target, is the last place tried that hides none.
// toTheRight: the tag goes right of the target, level with it, for a toolbar button at the frame's
// left edge, where a tag above has no room and a tag below would cover the sheet.
// sheet: the target is a spreadsheet cell, whose headings and data are drawn on a canvas where no
// obstacle shows them; {top, bottom, inkRows} of the grid places the tag by placeOnSheet.
// With no target the tag takes the band below the chapter label, or, when obstacles lie in that
// band, the margin left of them, or the first height below that hides least.
export function placeHeadline(
  rect,
  viewport,
  config = DEFAULT_HEADLINE_CONFIG,
  obstacles = [],
  { beside = false, toTheRight = false, sheet = null } = {},
) {
  const { height, gapPx, marginPx, defaultTop } = config;
  // A narrow frame (a portrait Short) is less wide than the tag's own limit.
  const maxWidth = Math.min(config.maxWidth, viewport.width - 2 * marginPx);
  const tagWidth = config.width ?? maxWidth;
  const halfWidth = maxWidth / 2;
  const minCenterX = marginPx + halfWidth;
  const maxCenterX = viewport.width - marginPx - halfWidth;
  const clampCenterX = (x) => Math.min(Math.max(x, minCenterX), maxCenterX);
  const clampTop = (y) => Math.min(Math.max(y, marginPx), viewport.height - marginPx - height);

  const besideWidth = Math.min(tagWidth, maxWidth);
  const weightHidden = (box) => obstacles.reduce((sum, obstacle) => sum + overlapArea(box, obstacle) * obstacle.weight, 0);

  if (!rect) {
    const band = { anchor: "default", centerX: clampCenterX(viewport.width / 2), top: clampTop(defaultTop), maxWidth, height };
    const bandBox = { left: band.centerX - tagWidth / 2, top: band.top, width: tagWidth, height };
    const inBand = obstacles.filter((obstacle) => overlapArea(bandBox, obstacle) > 0);
    if (inBand.length === 0) return band;
    // Everything level with the band counts, and what stands just above and below it: the line
    // beside a tall button is shorter than the button.
    const levelWithBand = obstacles.filter((box) => box.top < band.top + height + gapPx && box.top + box.height > band.top - gapPx);
    const contentLeft = Math.min(...levelWithBand.map((box) => box.left));
    const inMargin = marginCenterX(contentLeft, besideWidth, config);
    if (inMargin !== null) return { anchor: "default", centerX: inMargin, top: band.top, maxWidth: besideWidth, height };
    // The gap above the tag counts too, so a tag below a heading does not touch it, but text under
    // the tag itself counts for more than text in that gap.
    const hiddenAt = (top) =>
      weightHidden({ left: bandBox.left, top, width: tagWidth, height }) * viewport.height +
      weightHidden({ left: bandBox.left, top: top - gapPx, width: tagWidth, height: gapPx });
    let below = { top: band.top, weight: hiddenAt(band.top) };
    for (let top = band.top; top <= viewport.height - marginPx - height && below.weight > 0; top += 1) {
      const weight = hiddenAt(top);
      if (weight < below.weight) below = { top, weight };
    }
    return { ...band, top: below.top };
  }

  if (toTheRight) {
    const centerX = rect.left + rect.width + gapPx + besideWidth / 2;
    return { anchor: "right", centerX, top: clampTop(rect.top + rect.height / 2 - height / 2), maxWidth: besideWidth, height };
  }

  if (sheet) return placeOnSheet(rect, viewport, { ...config, width: besideWidth }, sheet);

  const besideFits = rect.left - gapPx - marginPx >= besideWidth;
  const besidePlacement = () => {
    const top = clampTop(rect.top + rect.height / 2 - height / 2);
    return { anchor: "beside", centerX: rect.left - gapPx - besideWidth / 2, top, maxWidth: besideWidth, height };
  };
  const hidesNothing = (place) => weightHidden({ left: place.centerX - besideWidth / 2, top: place.top, width: besideWidth, height }) === 0;
  // Below the chapter label, which holds the top of that margin.
  const marginPlacement = () => {
    const levelTop = Math.max(clampTop(rect.top + rect.height / 2 - height / 2), CHAPTER_LABEL_BOTTOM + gapPx);
    const levelWithTag = [...obstacles, rect].filter((box) => box.top < levelTop + height && box.top + box.height > levelTop);
    const inMargin = marginCenterX(Math.min(...levelWithTag.map((box) => box.left)), besideWidth, config);
    return inMargin === null ? null : { anchor: "margin", centerX: inMargin, top: levelTop, maxWidth: besideWidth, height };
  };
  if (beside && besideFits) {
    const level = besidePlacement();
    return hidesNothing(level) ? level : (marginPlacement() ?? level);
  }

  const centerX = clampCenterX(rect.left + rect.width / 2);
  const spaceAbove = rect.top - gapPx - marginPx;
  const spaceBelow = viewport.height - (rect.top + rect.height) - gapPx - marginPx;

  // Prefer above the target — a viewer reads top-to-bottom, so a label above what it names
  // reads before the eye reaches the target itself. Below only when there isn't room above;
  // whichever side has more room when neither fits the tag's full height, clamped inside the
  // frame rather than let the tag spill past an edge.
  const hiddenWeight = (top) => {
    const tag = { left: centerX - tagWidth / 2, top, width: tagWidth, height };
    return obstacles.reduce((sum, obstacle) => sum + overlapArea(tag, obstacle) * obstacle.weight, 0);
  };
  const aboveTop = rect.top - gapPx - height;
  const belowTop = rect.top + rect.height + gapPx;
  let anchor, top;
  if (spaceAbove >= height && spaceBelow >= height) {
    anchor = hiddenWeight(belowTop) < hiddenWeight(aboveTop) ? "below" : "above";
    top = anchor === "above" ? aboveTop : belowTop;
  } else if (spaceAbove >= height) {
    anchor = "above";
    top = aboveTop;
  } else if (spaceBelow >= height) {
    anchor = "below";
    top = belowTop;
  } else {
    anchor = spaceAbove >= spaceBelow ? "above" : "below";
    top = anchor === "above" ? rect.top - gapPx - height : rect.top + rect.height + gapPx;
  }

  const placed = { anchor, centerX, top: clampTop(top), maxWidth, height };
  // A portrait frame (a Short) has no margin beside the target, so a tag that hides content above
  // or below it moves to the height in the frame that hides least, clear of the target, and of
  // those the one nearest where it was.
  if (viewport.height > viewport.width && hiddenWeight(placed.top) > 0) {
    let best = { top: placed.top, weight: hiddenWeight(placed.top) };
    const subjectTop = rect.top - gapPx;
    const subjectBottom = rect.top + rect.height + gapPx;
    for (let candidate = marginPx; candidate <= viewport.height - marginPx - height; candidate += PORTRAIT_SCAN_STEP_PX) {
      if (candidate < subjectBottom && candidate + height > subjectTop) continue;
      const weight = hiddenWeight(candidate);
      const nearer = Math.abs(candidate - placed.top) < Math.abs(best.top - placed.top);
      if (weight < best.weight || (weight === best.weight && nearer)) best = { top: candidate, weight };
    }
    if (best.top !== placed.top) {
      return { anchor: best.top < rect.top ? "above" : "below", centerX, top: best.top, maxWidth, height };
    }
  }
  if (besideFits && hiddenWeight(placed.top) > 0) {
    const alt = besidePlacement();
    // The chapter label holds the top-left corner, so a tag beside a target near the top stays put.
    const clearOfChapterLabel = alt.top >= CHAPTER_LABEL_BOTTOM + gapPx;
    if (clearOfChapterLabel && hidesNothing(alt)) return alt;
  }
  if (hiddenWeight(placed.top) > 0) return marginPlacement() ?? placed;
  return placed;
}
