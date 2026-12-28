// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/filledFieldHeadline.test.js

import { describe, test, expect, vi, beforeEach } from "vitest";

const steps = vi.hoisted(() => []);
let fieldTop = 0;

vi.mock("../../../scripts/lib/video/overlay.js", () => ({
  rectOf: vi.fn(async () => ({ left: 100, top: fieldTop, width: 200, height: 40 })),
  pointTo: vi.fn(async (page, x, y) => steps.push(`point ${x},${y}`)),
  highlight: vi.fn(async () => {}),
  pageStill: vi.fn(async () => steps.push("still")),
}));

import { executeAction } from "../../../scripts/lib/video/actions.js";

function pageWithField(topAfterFill) {
  const locator = {
    first: () => locator,
    count: async () => 1,
    isVisible: async () => true,
    scrollIntoViewIfNeeded: async () => {},
    fill: async () => {
      steps.push("fill");
      fieldTop = topAfterFill;
    },
  };
  return { locator: () => locator };
}

const step = { action: "fill", target: "#periodEndDate", value: "2026-07-05", holdMs: 0 };
const ctx = { sceneId: "quarter-form", stepIndex: 4, onTargetRect: async (rect) => steps.push(`headline ${rect.top}`) };

describe("the headline of a filled field", () => {
  beforeEach(() => {
    steps.length = 0;
    fieldTop = 300;
  });

  test("goes up once the value is in, at the place the value moved the field to, with the pointer", async () => {
    await executeAction(pageWithField(430), step, ctx);
    expect(steps).toEqual(["point 200,320", "fill", "still", "point 200,450", "headline 430"]);
  });

  test("leaves the pointer where it is when the field stays", async () => {
    await executeAction(pageWithField(300), step, ctx);
    expect(steps).toEqual(["point 200,320", "fill", "still", "headline 300"]);
  });
});
