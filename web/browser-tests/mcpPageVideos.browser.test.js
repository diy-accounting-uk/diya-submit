// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/mcpPageVideos.browser.test.js
// The two videos of a VAT return on the page about assistants: each beside the steps for its own assistant, nothing from
// YouTube until the reader presses play, then the player of that video alone; and no axe-core violation at each width.

import { test, expect } from "@playwright/test";
import fs from "fs";
import path from "path";
import { THUMBNAIL_PANEL_WIDTH, WIDTH as THUMBNAIL_WIDTH } from "../../scripts/build-video-thumbnails.mjs";

const PUBLIC_ROOT = path.join(process.cwd(), "web/public");
const PAGE_URL = "http://localhost:3000/mcp.html";
const AXE_CORE_PATH = path.join(process.cwd(), "node_modules/axe-core/axe.min.js");
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const CONTENT_TYPES = {
  ".html": "text/html",
  ".js": "application/javascript",
  ".css": "text/css",
  ".toml": "text/x-toml",
  ".json": "application/json",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
const VIDEOS = [
  { id: "assistant-vat-chatgpt", assistant: "ChatGPT", heading: "ChatGPT plugin" },
  { id: "assistant-vat-claude", assistant: "Claude", heading: "Add it in Claude" },
];
const { videos } = JSON.parse(fs.readFileSync(path.join(PUBLIC_ROOT, "videos/publish.json"), "utf8"));

// Serves web/public from disk and records the requests to YouTube's hosts.
async function openPage(page, { language } = {}) {
  const youtubeRequests = [];
  await page.addInitScript((chosen) => {
    localStorage.setItem("consent.analytics", "declined");
    if (chosen) localStorage.setItem("siteLanguage", chosen);
  }, language);
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== "localhost") {
      if (/(^|\.)(youtube-nocookie\.com|youtube\.com|ytimg\.com)$/.test(url.hostname)) youtubeRequests.push(url.toString());
      return route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>player</title>" });
    }
    if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    const filePath = path.join(PUBLIC_ROOT, decodeURIComponent(url.pathname));
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return route.fulfill({ status: 404, body: "Not found" });
    const contentType = CONTENT_TYPES[path.extname(filePath)] ?? "application/octet-stream";
    return route.fulfill({ status: 200, contentType, body: fs.readFileSync(filePath) });
  });
  await page.goto(PAGE_URL, { waitUntil: "load" });
  return youtubeRequests;
}

const facadeOf = (page, id) => page.locator(`.video-facade[data-video="${id}"]`);

for (const { id, assistant, heading } of VIDEOS) {
  const video = videos.find((entry) => entry.id === id);

  test(`the video in ${assistant} is under "${heading}", with its own poster, title and steps, and asks nothing of YouTube`, async ({
    page,
  }) => {
    const youtubeRequests = await openPage(page);
    const facade = facadeOf(page, id);
    await expect(facade).toHaveCount(1);
    const headingAbove = await facade.evaluate((button) => {
      const isAbove = (title) => title.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING;
      return [...document.querySelectorAll("main h3")].filter(isAbove).at(-1).textContent;
    });
    expect(headingAbove).toBe(heading);

    const title = video.title.split(" | ")[0];
    await expect(facade).toHaveAccessibleName(`Play video: ${title}`);
    await expect(facade).toHaveAttribute("data-video-title", title);
    const poster = facade.locator("img");
    await poster.scrollIntoViewIfNeeded();
    await expect(poster).toHaveAttribute("src", `videos/posters/${id}.jpg`);
    await expect.poll(() => poster.evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
    await expect(page.locator(`main a[href="videos-hmrc-vat.html#${id}"]`)).toHaveCount(1);
    await expect(page.locator(`main a[href="watch/${id}"]`)).toHaveCount(1);
    expect(youtubeRequests).toEqual([]);
  });

  test(`pressing play opens the player of the video in ${assistant} and leaves the other video as it is`, async ({ page }) => {
    await openPage(page);
    await facadeOf(page, id).click();
    const player = page.locator("main iframe");
    await expect(player).toHaveCount(1);
    await expect(player).toHaveAttribute("src", `https://www.youtube-nocookie.com/embed/${encodeURIComponent(video.videoId)}?autoplay=1`);
    await expect(facadeOf(page, id)).toHaveCount(0);
    await expect(page.locator(".video-facade")).toHaveCount(1);
  });
}

for (const width of [1440, 390, 320]) {
  for (const language of ["en", "cy"]) {
    test(`at ${width}px, with the language choice ${language}, the play buttons are clear of the words and axe finds nothing`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openPage(page, { language });
      for (const { id } of VIDEOS) {
        const frame = await facadeOf(page, id).boundingBox();
        const play = await facadeOf(page, id).locator(".video-facade-play").boundingBox();
        expect(play.x).toBeGreaterThanOrEqual(frame.x + (frame.width * THUMBNAIL_PANEL_WIDTH) / THUMBNAIL_WIDTH);
        expect(play.x + play.width).toBeLessThanOrEqual(frame.x + frame.width);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.addScriptTag({ path: AXE_CORE_PATH });
      const violations = await page.evaluate(
        async (tags) =>
          (await window.axe.run(document, { runOnly: { type: "tag", values: tags } })).violations.map(({ id, nodes }) => [
            id,
            nodes[0].html,
          ]),
        WCAG_TAGS,
      );
      expect(violations).toEqual([]);
    });
  }
}
