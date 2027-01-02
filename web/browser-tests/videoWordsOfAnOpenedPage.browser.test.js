// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/videoWordsOfAnOpenedPage.browser.test.js
// The recorder on a step that opens a page: its words start when that page is on show, and not while the page before it
// still waits for the answer.

import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { test, expect } from "@playwright/test";

const ANSWER_AFTER_MS = 1500;
const SCRIPT = {
  name: "opened-page",
  title: "An opened page",
  description: "Two pages, of which the second is slow to answer.",
  auth: "none",
  pages: ["web/public/index.html"],
  viewport: { width: 640, height: 360 },
  deviceScaleFactor: 1,
  fps: 30,
  pacing: {
    perCharMs: 10,
    betweenActionsMs: 50,
    aroundMotionMs: 50,
    minResidualMs: 10,
    timerThresholdMs: 5000,
    timerFullScaleMs: 5000,
    waitCompressionAfterMs: 6000,
    waitCompressionFactor: 8,
  },
  captions: {
    fontPx: 40,
    lineHeightPx: 56,
    maxLines: 2,
    maxCharsPerLine: 46,
    charsPerSecond: 50,
    minMs: 300,
    fadeMs: 50,
    safeArea: { topPct: 5, bottomPct: 5, sidePct: 12.5 },
  },
  finalHoldMs: 100,
  scenes: [
    {
      id: "pages",
      chapter: "Pages",
      steps: [
        { action: "goto", url: "/first.html", caption: "The first page.", headline: "The first page" },
        { action: "goto", url: "/second.html", caption: "The second page.", headline: "The second page" },
      ],
    },
  ],
};

const secondsOf = (clock) => clock.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0);

test("the words of a step that opens a page start when the page is on show", async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "opened-page-"));
  const server = http.createServer((request, response) => {
    const isSecond = request.url === "/second.html";
    setTimeout(
      () => {
        response.setHeader("content-type", "text/html");
        response.end(`<!doctype html><title>Page</title><h1>${isSecond ? "Second" : "First"}</h1>`);
      },
      isSecond ? ANSWER_AFTER_MS : 0,
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const scriptFile = path.join(work, "opened-page.json");
    fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
    await promisify(execFile)(process.execPath, [
      "scripts/site-video-capture.js",
      ...["--script", scriptFile, "--base-url", `http://127.0.0.1:${server.address().port}`, "--out", path.join(work, "out")],
      ...["--no-narration", "--no-encode"],
    ]);

    const {
      steps: [, second],
    } = JSON.parse(fs.readFileSync(path.join(work, "out", "opened-page.timeline.json"), "utf8"));
    const vtt = fs.readFileSync(path.join(work, "out", "opened-page.vtt"), "utf8");
    const spokenFromMs = secondsOf(/(\S+) --> \S+[^\n]*\nThe second page\./.exec(vtt)[1]) * 1000;
    expect(second.waitMs).toBeGreaterThanOrEqual(ANSWER_AFTER_MS);
    expect(spokenFromMs).toBeGreaterThanOrEqual(second.startMs + ANSWER_AFTER_MS);
    expect(Math.abs(spokenFromMs - second.headlineFromMs)).toBeLessThan(500);
  } finally {
    server.closeAllConnections();
    server.close();
    fs.rmSync(work, { recursive: true, force: true });
  }
});
