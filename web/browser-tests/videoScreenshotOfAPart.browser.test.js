// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/videoScreenshotOfAPart.browser.test.js
// The recorder's capture of a moving page while stills of a part of it are taken: every frame that it keeps has the page's
// own shape.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import { createCapture } from "../../scripts/lib/video/capture.js";

const VIEWPORT = { width: 1280, height: 720 };
const PAGE = `<style>
  @keyframes across { to { transform: translateX(300px); } }
  #moving { width: 20px; height: 20px; background: #0a0; animation: across 1s linear infinite; }
</style><h1>A page</h1><div id="moving"></div>`;

// The frame header of a JPEG holds its height and then its width.
function jpegShape(bytes) {
  let at = 2;
  while (bytes[at + 1] < 0xc0 || bytes[at + 1] > 0xc2) at += 2 + bytes.readUInt16BE(at + 2);
  return (bytes.readUInt16BE(at + 7) / bytes.readUInt16BE(at + 5)).toFixed(2);
}

test("a still of a part of the page leaves no frame of that part in the recording", async ({ browser }) => {
  const framesDir = fs.mkdtempSync(path.join(os.tmpdir(), "part-of-a-page-"));
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  try {
    const page = await context.newPage();
    await page.setContent(PAGE);
    const capture = createCapture("screencast", { page, framesDir, maxWidth: 2560, maxHeight: 1440 });
    await capture.start();
    for (let still = 0; still < 20; still += 1) {
      const kept = capture.frames.length;
      await page.screenshot({ clip: { x: 0, y: 0, width: 300, height: 300 } });
      await page.waitForTimeout(40);
      // A machine under load sends its next frame later than that.
      await expect.poll(() => capture.frames.length, { intervals: [40] }).toBeGreaterThan(kept);
    }
    const frames = await capture.stop();

    expect(frames.length).toBeGreaterThanOrEqual(20);
    const shapes = fs.readdirSync(framesDir).map((file) => jpegShape(fs.readFileSync(path.join(framesDir, file))));
    expect([...new Set(shapes)]).toEqual([(VIEWPORT.width / VIEWPORT.height).toFixed(2)]);
  } finally {
    await context.close();
    fs.rmSync(framesDir, { recursive: true, force: true });
  }
});
