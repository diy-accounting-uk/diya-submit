// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/lib/video/capture.js
//
// Frame capture — design section 2 and 6.1. The primary path owns a CDP screencast session
// directly rather than using Playwright's `recordVideo` (25fps, fixed; accumulating timestamp
// drift; VP8; no drawn cursor — see the design's section 1.5/2 for the open issues this avoids).
// A fixed-cadence `page.screenshot()` fallback sits behind the same start/stop/setCompression
// interface for a CI container where screencast frame delivery proves unreliable.
//
// Both capture modes write a frames/%06d.jpg ledger of { index, tMs } consumed by
// scripts/lib/video/encode.js's buildManifest.

import fs from "fs";
import path from "path";
import { frameFileName } from "./encode.js";
import { paintOnce, twoFramesDrawn } from "./settledPage.js";

// Section 4.4: once a wait is compressing, the video runs `factor` times as fast as the wait. One frame in every
// `factor` is kept, and the time that the video leaves out is taken off the time of every later frame. The recorder
// takes the same time off its own clock (savedMs), so the captions and the narration stay with their pictures.
class CompressionGate {
  constructor() {
    this.active = false;
    this.factor = 1;
    this.counter = 0;
    this.sinceMs = 0;
    this.savedBeforeMs = 0;
    this.paused = false;
  }
  setActive(active, factor = 1) {
    this.savedBeforeMs = this.savedMs();
    this.active = active;
    this.factor = Math.max(1, factor);
    this.counter = 0;
    this.sinceMs = performance.now();
  }
  // A paused capture leaves out all of its time already, so a wait that is compressed in it saves none.
  setPaused(paused) {
    this.savedBeforeMs = this.savedMs();
    this.paused = paused;
    this.sinceMs = performance.now();
  }
  savedMs() {
    const isSaving = this.active && !this.paused;
    return this.savedBeforeMs + (isSaving ? (performance.now() - this.sinceMs) * (1 - 1 / this.factor) : 0);
  }
  shouldWrite() {
    if (!this.active) return true;
    this.counter += 1;
    return this.counter % this.factor === 0;
  }
}

// A page screenshot lays the page out again at its device pixel size for as long as it takes, and
// the screencast can send a frame of that state: the page's top-left part, enlarged. Such a frame
// reports a device width other than the page's own viewport.
export function isPageAtItsOwnSize(metadata, viewport) {
  return metadata.deviceWidth === viewport.width && metadata.deviceHeight === viewport.height;
}

export class CdpScreencastCapture {
  constructor({ page, framesDir, maxWidth = 1920, maxHeight = 1080, quality = 85 }) {
    this.page = page;
    this.framesDir = framesDir;
    this.maxWidth = maxWidth;
    this.maxHeight = maxHeight;
    this.quality = quality;
    this.frames = [];
    this.gate = new CompressionGate();
    this.writeIndex = 0;
    this.t0 = null;
    this.session = null;
    this.paused = false;
    this.pausedAtMs = null;
    this.pausedTotalMs = 0;
    this.held = false;
    this.notBeforeMs = 0;
    this.screenshots = 0;
    this.guardedPages = new WeakSet();
  }

  setCompression(active, factor) {
    this.gate.setActive(active, factor);
  }

  // The time that the compressed waits so far leave out of the video.
  savedMs() {
    return this.gate.savedMs();
  }

  // An off-camera scene (scriptSchema's "offCamera") pauses capture for its duration: the
  // screencast keeps streaming and every frame is still acked (the CDP stream stalls without
  // one), but none are written, so no still of that scene ever reaches the frames ledger. The
  // cumulative paused time is subtracted from every later frame's own timestamp, so the two
  // frames either side of the pause land back to back in the manifest instead of the encoded
  // video holding on a frozen frame for however long the off-camera scene really took.
  pause() {
    this.gate.setPaused(true);
    this.paused = true;
    this.pausedAtMs = performance.now();
  }

  resume() {
    if (this.pausedAtMs !== null) this.pausedTotalMs += performance.now() - this.pausedAtMs;
    this.gate.setPaused(false);
    this.paused = false;
    this.pausedAtMs = null;
  }

  // Runs take, which takes a screenshot of the recorded page, with no frame written until the page is back at its own
  // size. Chrome draws the page at another size to take a screenshot, and a frame of it can carry the page's own size
  // in its metadata, so its picture is not to be told from a right one. The clock runs on, as it does for a held page.
  async keepOut(take) {
    this.screenshots += 1;
    try {
      return await take();
    } finally {
      // Chrome sends one more frame of the screenshot's own shape after the screenshot is over, so the page draws itself
      // again before a frame counts. A page that another replaces, or that closes, has nothing to draw.
      await this.page.evaluate(twoFramesDrawn).catch(() => {});
      this.screenshots -= 1;
      this.notBeforeMs = Math.max(this.notBeforeMs, Date.now());
      // A page that stands still sends no frame of what changed while the frames were kept out. A page that another
      // replaces, or that closes, has nothing to send.
      await this.page.evaluate(paintOnce).catch(() => {});
    }
  }

  // A still, a failure's picture and a step shared with the behaviour tests all take their own screenshots of the page.
  keepScreenshotsOut(page) {
    if (this.guardedPages.has(page)) return;
    this.guardedPages.add(page);
    const screenshot = page.screenshot.bind(page);
    page.screenshot = (options) => (page === this.page ? this.keepOut(() => screenshot(options)) : screenshot(options));
  }

  // While a page is held (settledPage.js) no frame is written and the clock runs on, so the video
  // stays on the frame before it. A frame painted before the release can arrive after it, so the
  // release names the moment from which a frame counts.
  hold() {
    this.held = true;
  }

  release(fromMs) {
    this.held = false;
    this.notBeforeMs = Math.max(this.notBeforeMs, fromMs);
  }

  async start() {
    fs.mkdirSync(this.framesDir, { recursive: true });
    this.t0 = performance.now();
    await this.attach();
  }

  // Records another page from here on (a tab a step followed, or the page it came back to). The
  // frames keep one numbering and one clock across the switch.
  async follow(page) {
    if (this.session) {
      await this.session.send("Page.stopScreencast").catch(() => {});
      await this.session.detach().catch(() => {});
    }
    this.page = page;
    await this.attach();
  }

  async attach() {
    this.keepScreenshotsOut(this.page);
    const session = await this.page.context().newCDPSession(this.page);
    this.session = session;
    session.on("Page.screencastFrame", async ({ data, metadata, sessionId }) => {
      const onShow = !this.paused && !this.held && this.screenshots === 0 && (metadata.timestamp ?? Infinity) * 1000 >= this.notBeforeMs;
      if (onShow && isPageAtItsOwnSize(metadata, this.page.viewportSize()) && this.gate.shouldWrite()) {
        this.writeIndex += 1;
        const filePath = path.join(this.framesDir, frameFileName(this.writeIndex));
        fs.writeFileSync(filePath, Buffer.from(data, "base64"));
        this.frames.push({ index: this.writeIndex, tMs: performance.now() - this.t0 - this.pausedTotalMs - this.savedMs() });
      }
      // The screencast stream stalls without the ack, whether or not this frame was written.
      await session.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await session.send("Page.startScreencast", {
      format: "jpeg",
      quality: this.quality,
      maxWidth: this.maxWidth,
      maxHeight: this.maxHeight,
    });
  }

  async stop() {
    if (this.session) {
      await this.session.send("Page.stopScreencast").catch(() => {});
    }
    return this.frames;
  }
}

// Fallback 1 from design section 2: a fixed-cadence page.screenshot() poll. Deterministic and
// dependency-free, at the cost of steppier pointer motion between frames.
export class ScreenshotCadenceCapture {
  constructor({ page, framesDir, fps = 25 }) {
    this.page = page;
    this.framesDir = framesDir;
    this.intervalMs = 1000 / fps;
    this.frames = [];
    this.gate = new CompressionGate();
    this.writeIndex = 0;
    this.t0 = null;
    this.timer = null;
    this.capturing = false;
    this.paused = false;
    this.pausedAtMs = null;
    this.pausedTotalMs = 0;
    this.held = false;
    this.notBeforeMs = 0;
  }

  setCompression(active, factor) {
    this.gate.setActive(active, factor);
  }

  // The time that the compressed waits so far leave out of the video.
  savedMs() {
    return this.gate.savedMs();
  }

  // See CdpScreencastCapture.pause/resume: an off-camera scene stops writing ticks entirely
  // (not just gating them) and its real duration is subtracted from every later tick's
  // timestamp, so the manifest never holds on a frozen frame for that long.
  pause() {
    this.gate.setPaused(true);
    this.paused = true;
    this.pausedAtMs = performance.now();
  }

  resume() {
    if (this.pausedAtMs !== null) this.pausedTotalMs += performance.now() - this.pausedAtMs;
    this.gate.setPaused(false);
    this.paused = false;
    this.pausedAtMs = null;
  }

  // See CdpScreencastCapture.hold/release. A screenshot is of the page as it stands, so none is late.
  hold() {
    this.held = true;
  }

  release() {
    this.held = false;
  }

  async start() {
    fs.mkdirSync(this.framesDir, { recursive: true });
    this.t0 = performance.now();
    this.capturing = true;
    const tick = async () => {
      if (!this.capturing) return;
      if (this.paused || this.held) {
        // Dropped outright: no write, no index bump — nothing here is a frame the video ever
        // scrubs past, unlike the compression gate's thinned-but-still-numbered skips.
      } else if (this.gate.shouldWrite()) {
        this.writeIndex += 1;
        const filePath = path.join(this.framesDir, frameFileName(this.writeIndex));
        try {
          const buffer = await this.page.screenshot({ type: "jpeg", quality: 85 });
          fs.writeFileSync(filePath, buffer);
          this.frames.push({ index: this.writeIndex, tMs: performance.now() - this.t0 - this.pausedTotalMs - this.savedMs() });
        } catch {
          // A screenshot mid-navigation can throw; skip this tick rather than abort capture.
        }
      } else {
        this.writeIndex += 1; // keeps frame numbering monotonic even when this tick is skipped
      }
      this.timer = setTimeout(tick, this.intervalMs);
    };
    this.timer = setTimeout(tick, this.intervalMs);
  }

  // A screenshot of the page being recorded is the frame, so following a page is only naming it.
  async follow(page) {
    this.page = page;
  }

  async stop() {
    this.capturing = false;
    if (this.timer) clearTimeout(this.timer);
    return this.frames;
  }
}

export function createCapture(mode, opts) {
  if (mode === "screenshot") return new ScreenshotCadenceCapture(opts);
  if (mode === "screencast") return new CdpScreencastCapture(opts);
  throw new Error(`createCapture: unknown mode "${mode}"`);
}
