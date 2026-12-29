// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/headlinePlacement.test.js

import { describe, test, expect } from "vitest";
import { DEFAULT_HEADLINE_CONFIG, placeHeadline } from "../../../scripts/lib/video/headlinePlacement.js";

const viewport = { width: 1920, height: 1080 };
const config = { maxWidth: 680, height: 64, gapPx: 22, marginPx: 28, defaultTop: 132 };

function assertClearOfTarget(placement, rect) {
  const tagTop = placement.top;
  const tagBottom = placement.top + config.height;
  const targetTop = rect.top;
  const targetBottom = rect.top + rect.height;
  const overlaps = tagBottom > targetTop && tagTop < targetBottom;
  expect(overlaps).toBe(false);
}

function assertInsideFrame(placement) {
  expect(placement.top).toBeGreaterThanOrEqual(0);
  expect(placement.top + config.height).toBeLessThanOrEqual(viewport.height);
  expect(placement.centerX - placement.maxWidth / 2).toBeGreaterThanOrEqual(0);
  expect(placement.centerX + placement.maxWidth / 2).toBeLessThanOrEqual(viewport.width);
}

describe("placeHeadline", () => {
  test("no target places the default band clear of the top-left chapter label", () => {
    const placement = placeHeadline(null, viewport, config);
    expect(placement.anchor).toBe("default");
    expect(placement.top).toBe(config.defaultTop);
    expect(placement.centerX).toBe(viewport.width / 2);
    assertInsideFrame(placement);
  });

  test("a target with room above places the tag above it", () => {
    const rect = { left: 860, top: 500, width: 200, height: 60 };
    const placement = placeHeadline(rect, viewport, config);
    expect(placement.anchor).toBe("above");
    expect(placement.top + config.height).toBeLessThanOrEqual(rect.top - config.gapPx);
    assertClearOfTarget(placement, rect);
    assertInsideFrame(placement);
  });

  test("a target near the top of the frame places the tag below it", () => {
    const rect = { left: 860, top: 10, width: 200, height: 40 };
    const placement = placeHeadline(rect, viewport, config);
    expect(placement.anchor).toBe("below");
    expect(placement.top).toBeGreaterThanOrEqual(rect.top + rect.height + config.gapPx);
    assertClearOfTarget(placement, rect);
    assertInsideFrame(placement);
  });

  test("a target near the bottom of the frame places the tag above it", () => {
    const rect = { left: 860, top: 1040, width: 200, height: 30 };
    const placement = placeHeadline(rect, viewport, config);
    expect(placement.anchor).toBe("above");
    expect(placement.top + config.height).toBeLessThanOrEqual(rect.top - config.gapPx);
    assertClearOfTarget(placement, rect);
    assertInsideFrame(placement);
  });

  test("a target near a side edge keeps the tag inside the frame, still centred on it where room allows", () => {
    const rect = { left: 10, top: 500, width: 40, height: 40 };
    const placement = placeHeadline(rect, viewport, config);
    assertInsideFrame(placement);
    assertClearOfTarget(placement, rect);
  });

  test("a target too tall for a full margin on either side still keeps the tag clear, on whichever side has more room", () => {
    const rect = { left: 200, top: 100, width: 400, height: 900 };
    const placement = placeHeadline(rect, viewport, config);
    expect(placement.anchor).toBe("above");
    assertInsideFrame(placement);
    assertClearOfTarget(placement, rect);
  });

  test("when both sides clear the target, the tag takes the side that hides less content", () => {
    const rect = { left: 860, top: 500, width: 200, height: 60 };
    const controlAbove = { left: 760, top: 400, width: 400, height: 60, weight: 4 };
    const textBelow = { left: 760, top: 600, width: 400, height: 20, weight: 1 };
    const marginContent = { left: 0, top: 0, width: 760, height: 1080, weight: 1 };
    expect(placeHeadline(rect, viewport, config, [controlAbove, textBelow, marginContent]).anchor).toBe("below");
    expect(placeHeadline(rect, viewport, config, []).anchor).toBe("above");
  });

  test("a side that hides content still loses to the only side that clears the target", () => {
    const rect = { left: 860, top: 100, width: 200, height: 60 };
    const controlBelow = { left: 760, top: 182, width: 400, height: 60, weight: 4 };
    const marginContent = { left: 0, top: 0, width: 760, height: 1080, weight: 1 };
    expect(placeHeadline(rect, viewport, config, [controlBelow, marginContent]).anchor).toBe("below");
  });
});

describe("placeHeadline beside the target", () => {
  const viewport = { width: 1920, height: 1080 };
  const config = { ...DEFAULT_HEADLINE_CONFIG, width: 400 };

  test("sits in the margin left of the target, level with it", () => {
    const rect = { left: 609, top: 300, width: 700, height: 24 };
    const placement = placeHeadline(rect, viewport, config, [], { beside: true });
    expect(placement.anchor).toBe("beside");
    expect(placement.centerX + placement.maxWidth / 2).toBeLessThanOrEqual(rect.left - DEFAULT_HEADLINE_CONFIG.gapPx);
    expect(placement.top + placement.height / 2).toBe(rect.top + rect.height / 2);
  });

  test("falls back to above or below when the margin is narrower than the tag", () => {
    const rect = { left: 200, top: 300, width: 700, height: 24 };
    expect(placeHeadline(rect, viewport, config, [], { beside: true }).anchor).not.toBe("beside");
  });
});

describe("placeHeadline to the right of a toolbar button", () => {
  const viewport = { width: 1920, height: 1080 };
  const saveButton = { left: 8, top: 37, width: 28, height: 28 };
  const config = { ...DEFAULT_HEADLINE_CONFIG, width: 160 };

  test("the tag starts a gap right of the button and ends above the sheet's column headers", () => {
    const placement = placeHeadline(saveButton, viewport, config, [], { toTheRight: true });
    expect(placement.anchor).toBe("right");
    expect(placement.centerX - config.width / 2).toBe(saveButton.left + saveButton.width + config.gapPx);
    expect(placement.top).toBe(config.marginPx);
    expect(placement.top + placement.height).toBeLessThan(106);
  });
});

describe("placeHeadline on a spreadsheet", () => {
  const viewport = { width: 1920, height: 1080 };
  const config = { ...DEFAULT_HEADLINE_CONFIG, width: 380 };
  const headingsBottom = 250;
  const rowHeight = 20;
  // Heading rows and two rows of data from the grid's top, and nothing below them.
  const dataBottom = headingsBottom + 2 * rowHeight;
  const grid = { top: 126, bottom: 1000 };
  const sheet = { ...grid, inkRows: Array.from({ length: grid.bottom - grid.top }, (_, row) => (grid.top + row < dataBottom ? 40 : 0)) };

  test.each([
    ["at the left edge", 49],
    ["in the middle", 900],
    ["at the right edge", 1840],
  ])("the tag for a cell %s covers no heading row, no data and not the cell's row", (_where, left) => {
    const cell = { left, top: headingsBottom, width: 70, height: rowHeight };
    const placement = placeHeadline(cell, viewport, config, [], { sheet });
    expect(placement.top).toBe(dataBottom + config.gapPx);
    expect(placement.top).toBeGreaterThan(cell.top + cell.height);
    expect(placement.top + placement.height).toBeLessThanOrEqual(grid.bottom);
    const tagLeft = placement.centerX - config.width / 2;
    expect(tagLeft).toBeGreaterThanOrEqual(config.marginPx);
    expect(tagLeft + config.width).toBeLessThanOrEqual(viewport.width - config.marginPx);
    expect(Math.abs(placement.centerX - (left + cell.width / 2))).toBeLessThanOrEqual(config.width / 2);
  });

  test("a cell below the data has the tag under its own row", () => {
    const cell = { left: 900, top: 700, width: 70, height: rowHeight };
    expect(placeHeadline(cell, viewport, config, [], { sheet }).top).toBe(cell.top + cell.height + config.gapPx);
  });

  test("a sheet full to its foot has the tag under the cell, where it hides least", () => {
    const inkRows = Array.from({ length: grid.bottom - grid.top }, (_, row) => (grid.top + row >= 600 && grid.top + row < 700 ? 0 : 40));
    const cell = { left: 900, top: 300, width: 70, height: rowHeight };
    const placement = placeHeadline(cell, viewport, config, [], { sheet: { ...grid, inkRows } });
    expect(placement.top).toBeGreaterThanOrEqual(600);
    expect(placement.top + placement.height).toBeLessThanOrEqual(700);
  });

  test("a cell at the foot of the grid has the tag above its row", () => {
    const cell = { left: 900, top: 975, width: 70, height: rowHeight };
    const placement = placeHeadline(cell, viewport, config, [], { sheet });
    expect(placement.top + placement.height).toBeLessThan(cell.top);
  });
});

describe("placeHeadline keeps off page content", () => {
  const viewport = { width: 1920, height: 1080 };
  const config = { ...DEFAULT_HEADLINE_CONFIG, width: 400 };

  test("a tag that would hide the next label moves to an empty margin beside the target", () => {
    const rect = { left: 609, top: 400, width: 700, height: 40 };
    const labelAbove = { left: 609, top: 330, width: 300, height: 24, weight: 1 };
    const labelBelow = { left: 609, top: 470, width: 300, height: 24, weight: 1 };
    expect(placeHeadline(rect, viewport, config, [labelAbove, labelBelow]).anchor).toBe("beside");
  });

  test("a tag that hides nothing above or below stays there", () => {
    const rect = { left: 609, top: 400, width: 700, height: 40 };
    expect(placeHeadline(rect, viewport, config, []).anchor).toBe("above");
  });

  test("a tag that would hide text on every side of its target takes the margin left of the page, level with the target", () => {
    const narrow = { ...config, width: 380 };
    const rect = { left: 1200, top: 500, width: 100, height: 40 };
    const page = { left: 576, top: 200, width: 768, height: 700, weight: 1 };
    const placement = placeHeadline(rect, viewport, narrow, [page]);
    expect(placement.anchor).toBe("margin");
    expect(placement.centerX + 380 / 2).toBeLessThanOrEqual(page.left - config.gapPx);
    expect(placement.top + config.height / 2).toBe(rect.top + rect.height / 2);
  });

  test("a tag with no target passes over lines of text to the first height that hides none", () => {
    const wide = { ...config, width: 600 };
    const lines = [120, 180, 240].map((top) => ({ left: 100, top, width: 1700, height: 40, weight: 1 }));
    expect(placeHeadline(null, viewport, wide, lines).top).toBe(280 + config.gapPx);
  });

  test("a tag with no target takes the band when no h1 is in it", () => {
    const placement = placeHeadline(null, viewport, config, []);
    expect(placement.top).toBe(DEFAULT_HEADLINE_CONFIG.defaultTop);
    expect(placement.centerX).toBe(viewport.width / 2);
  });

  test("a tag with no target moves into the margin left of an h1 in the band", () => {
    const h1 = { left: 576, top: 130, width: 600, height: 50, weight: 1 };
    const placement = placeHeadline(null, viewport, config, [h1]);
    expect(placement.centerX + placement.maxWidth / 2).toBeLessThanOrEqual(h1.left - DEFAULT_HEADLINE_CONFIG.gapPx);
  });

  test("a tag with no target goes below an h1 when the margin is too narrow", () => {
    const narrow = { width: 1280, height: 720 };
    const h1 = { left: 100, top: 130, width: 1000, height: 50, weight: 1 };
    const placement = placeHeadline(null, narrow, config, [h1]);
    expect(placement.top).toBeGreaterThanOrEqual(h1.top + h1.height);
  });
});

describe("placeHeadline in a margin that the tag nearly fills", () => {
  const viewport = { width: 1920, height: 1080 };
  const page = { left: 576, top: 60, width: 768, height: 900, weight: 1 };

  test("a tag with no target is centred in the margin when it leaves a little room on each side", () => {
    const placement = placeHeadline(null, viewport, { ...DEFAULT_HEADLINE_CONFIG, width: 540 }, [page]);
    expect(placement.top).toBe(DEFAULT_HEADLINE_CONFIG.defaultTop);
    expect(placement.centerX - 540 / 2).toBe(18);
    expect(placement.centerX + 540 / 2).toBe(page.left - 18);
  });

  test("a tag with no target keeps off a line that starts just above the band", () => {
    const button = { left: 700, top: 130, width: 200, height: 40, weight: 1 };
    const label = { left: 590, top: 100, width: 90, height: 20, weight: 1 };
    const placement = placeHeadline(null, viewport, { ...DEFAULT_HEADLINE_CONFIG, width: 300 }, [button, label]);
    expect(placement.centerX + 300 / 2).toBeLessThanOrEqual(label.left);
  });

  test("a tag too wide for the margin covers no text when a gap holds the tag without its clearance", () => {
    const above = { left: 100, top: 100, width: 1700, height: 200, weight: 1 };
    const below = { left: 100, top: 300 + DEFAULT_HEADLINE_CONFIG.height, width: 1700, height: 700, weight: 1 };
    const placement = placeHeadline(null, viewport, { ...DEFAULT_HEADLINE_CONFIG, width: 600 }, [above, below]);
    expect(placement.top).toBe(300);
  });

  test("a tag set beside its target takes the page's margin when the place beside it hides a column", () => {
    const cell = { left: 900, top: 380, width: 340, height: 100 };
    const column = { left: 600, top: 380, width: 120, height: 100, weight: 1 };
    const placement = placeHeadline(cell, viewport, { ...DEFAULT_HEADLINE_CONFIG, width: 380 }, [column], { beside: true });
    expect(placement.anchor).toBe("margin");
    expect(placement.centerX + 380 / 2).toBeLessThanOrEqual(column.left);
  });
});

describe("placeHeadline in a portrait frame", () => {
  const viewport = { width: 360, height: 640 };
  const config = { ...DEFAULT_HEADLINE_CONFIG, width: 300 };

  test("a tag that would cover a field above the target moves to a height that hides nothing", () => {
    const rect = { left: 30, top: 400, width: 300, height: 44 };
    const fieldAbove = { left: 30, top: 300, width: 300, height: 80, weight: 4 };
    const textBelow = { left: 30, top: 466, width: 300, height: 150, weight: 1 };
    const textTop = { left: 30, top: 0, width: 300, height: 120, weight: 1 };
    const placement = placeHeadline(rect, viewport, config, [fieldAbove, textBelow, textTop]);
    expect(placement.top).toBeGreaterThanOrEqual(120);
    expect(placement.top + placement.height).toBeLessThanOrEqual(300);
    expect(placement.anchor).toBe("above");
  });

  test("a tag that hides nothing above the target stays there", () => {
    const rect = { left: 30, top: 400, width: 300, height: 44 };
    const placement = placeHeadline(rect, viewport, config, [{ left: 30, top: 500, width: 300, height: 40, weight: 4 }]);
    expect(placement).toMatchObject({ anchor: "above", top: 400 - config.gapPx - config.height });
  });

  test("when every height hides something, the tag takes the one that hides least and never covers the target", () => {
    const rect = { left: 30, top: 300, width: 300, height: 44 };
    const text = { left: 0, top: 0, width: 360, height: 640, weight: 1 };
    const control = { left: 30, top: 200, width: 300, height: 60, weight: 4 };
    const placement = placeHeadline(rect, viewport, config, [text, control]);
    const overlapsTarget =
      placement.top < rect.top + rect.height + config.gapPx && placement.top + placement.height > rect.top - config.gapPx;
    expect(overlapsTarget).toBe(false);
    expect(placement.top >= 260 || placement.top + placement.height <= 200).toBe(true);
  });
});
