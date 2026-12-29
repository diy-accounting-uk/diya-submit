// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/marketingEarningsScreenshot.test.js

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import {
  EARNINGS_SHOWN,
  PICTURE_FILE,
  PICTURE_SIZE,
  VIEWPORT,
  assertEarnings,
  parseArgs,
} from "../../../scripts/marketing-earnings-screenshot.mjs";

const sections = JSON.parse(fs.readFileSync("web/marketing/marketing.json", "utf8")).sections;
const shot = sections
  .flatMap((section) => section.sets)
  .flatMap((set) => set.screenshots)
  .find(({ file }) => `web/marketing/${file}` === PICTURE_FILE);

describe("marketing earnings screenshot", () => {
  it("checks the page for the figures that the post's alt text names", () => {
    const { credit, cash, subscribers } = EARNINGS_SHOWN;
    expect(shot.alt).toContain(`The credit is ${credit.paid} paid.`);
    expect(shot.alt).toContain(`The cash is ${cash.held} held and ${cash.payable} payable.`);
    expect(shot.alt).toContain(`a pass that brought ${subscribers} subscribers`);
  });

  it("scales the page to the size of the picture that the post states", () => {
    expect({ width: shot.width, height: shot.height }).toEqual(PICTURE_SIZE);
    expect(PICTURE_SIZE.width / VIEWPORT.width).toBe(PICTURE_SIZE.height / VIEWPORT.height);
  });

  it("refuses a page that shows another figure", () => {
    expect(() => assertEarnings(structuredClone(EARNINGS_SHOWN))).not.toThrow();
    expect(() => assertEarnings({ ...EARNINGS_SHOWN, subscribers: "2" })).toThrow('"subscribers":"2"');
  });

  it("writes the post's picture unless --out names another file, and refuses any other argument", () => {
    expect(parseArgs([]).out).toBe(PICTURE_FILE);
    expect(parseArgs(["--out", "target/earnings.png"]).out).toBe("target/earnings.png");
    expect(() => parseArgs(["--width", "390"])).toThrow("--width");
    expect(() => parseArgs(["--out"])).toThrow("--out");
  });
});
