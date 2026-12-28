// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/videoHighlightFollows.browser.test.js
// The recorder's ring round a field, on a page that puts a message above the field while the ring shows.

import { test, expect } from "@playwright/test";
import { highlight, installOverlay, rectOf } from "../../scripts/lib/video/overlay.js";

const PAGE_URL = "http://localhost:3000/video-highlight.html";
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>body{margin:40px}p{height:16px;margin:0}</style></head>
<body><main><div id="messages"></div><label for="vatNumber">VAT number</label><div><input id="vatNumber" style="width:300px;height:40px"></div></main></body></html>`;

const HOLD_MS = 10_000;

async function openPage(page) {
  await page.setViewportSize({ width: 800, height: 600 });
  await installOverlay(page);
  await page.route(PAGE_URL, (route) => route.fulfill({ status: 200, contentType: "text/html", body: PAGE }));
  await page.goto(PAGE_URL, { waitUntil: "load" });
  return { field: page.locator("#vatNumber"), ring: page.locator('#svc-overlay > div[style*="border: 3px solid"]') };
}

const showMessage = (page) =>
  page.evaluate(() => {
    document.getElementById("messages").innerHTML = "<p>That number is right.</p>";
  });

test("the ring moves with the field when a message pushes the field down", async ({ page }) => {
  const { field, ring } = await openPage(page);
  const before = await rectOf(field);
  await highlight(page, before, HOLD_MS);
  await showMessage(page);

  const after = await rectOf(field);
  expect(after.top).toBe(before.top + 16);
  await expect.poll(async () => (await rectOf(ring)).top).toBe(after.top);
  expect((await rectOf(ring)).left).toBe(after.left);
});

test("the ring of a rectangle that no element has stays where it was drawn", async ({ page }) => {
  const { field, ring } = await openPage(page);
  const { left, top } = await rectOf(field);
  await highlight(page, { left: left - 10, top: top - 10, width: 200, height: 90 }, HOLD_MS);
  await showMessage(page);

  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const drawn = await rectOf(ring);
  expect({ left: drawn.left, top: drawn.top }).toEqual({ left: left - 10, top: top - 10 });
});
