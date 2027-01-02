// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/capture.test.js

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";
import { CdpScreencastCapture, isPageAtItsOwnSize } from "../../../scripts/lib/video/capture.js";
import { paintOnce, twoFramesDrawn } from "../../../scripts/lib/video/settledPage.js";

const viewport = { width: 1920, height: 1080 };

describe("isPageAtItsOwnSize", () => {
  test("holds for a frame of the page's own viewport", () => {
    expect(isPageAtItsOwnSize({ deviceWidth: 1920, deviceHeight: 1080 }, viewport)).toBe(true);
  });

  test("fails for a frame sent while a screenshot lays the page out at its device pixel size", () => {
    expect(isPageAtItsOwnSize({ deviceWidth: 3840, deviceHeight: 2160 }, viewport)).toBe(false);
  });
});

describe("CdpScreencastCapture", () => {
  let dir;
  let sendFrame;
  let session;
  let page;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "capture-"));
    session = {
      on: (name, handler) => {
        sendFrame = handler;
      },
      send: vi.fn().mockResolvedValue(undefined),
      detach: vi.fn().mockResolvedValue(undefined),
    };
    page = {
      viewportSize: () => viewport,
      context: () => ({ newCDPSession: async () => session }),
      screenshot: vi.fn().mockResolvedValue("a still"),
      evaluate: vi.fn().mockResolvedValue(undefined),
    };
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const frame = (text, width, height, sessionId, paintedAtMs) => ({
    data: Buffer.from(text).toString("base64"),
    metadata: { deviceWidth: width, deviceHeight: height, ...(paintedAtMs ? { timestamp: paintedAtMs / 1000 } : {}) },
    sessionId,
  });

  describe("a compressed wait", () => {
    let nowMs;
    beforeEach(() => {
      nowMs = 0;
      vi.spyOn(performance, "now").mockImplementation(() => nowMs);
    });
    afterEach(() => vi.restoreAllMocks());

    const startedCapture = async () => {
      const capture = new CdpScreencastCapture({ page, framesDir: dir });
      await capture.start();
      return capture;
    };

    test("runs as many times faster in the video as its factor, and leaves the time after it at its own speed", async () => {
      const capture = await startedCapture();
      nowMs = 6000;
      capture.setCompression(true, 8);
      nowMs = 14000;
      expect(capture.savedMs()).toBe(7000);
      nowMs = 38000;
      capture.setCompression(false);
      expect(capture.savedMs()).toBe(28000);
      nowMs = 40000;
      await sendFrame(frame("after the wait", 1920, 1080, 1));
      expect(capture.frames).toEqual([{ index: 1, tMs: 12000 }]);
    });

    test("saves nothing in a capture that is paused, whose time is left out already", async () => {
      const capture = await startedCapture();
      nowMs = 1000;
      capture.pause();
      nowMs = 7000;
      capture.setCompression(true, 8);
      nowMs = 15000;
      capture.setCompression(false);
      nowMs = 16000;
      capture.resume();
      expect(capture.savedMs()).toBe(0);
      nowMs = 18000;
      await sendFrame(frame("on camera again", 1920, 1080, 1));
      expect(capture.frames).toEqual([{ index: 1, tMs: 3000 }]);
    });
  });

  test("writes no frame of a held page, nor one painted before the release that arrives after it", async () => {
    const capture = new CdpScreencastCapture({ page, framesDir: dir });
    await capture.start();
    await sendFrame(frame("page before", 1920, 1080, 1, 1000));
    capture.hold();
    await sendFrame(frame("unsettled", 1920, 1080, 2, 2000));
    capture.release(3000);
    await sendFrame(frame("late", 1920, 1080, 3, 2900));
    await sendFrame(frame("settled", 1920, 1080, 4, 3100));

    await capture.stop();
    expect(fs.readdirSync(dir).map((name) => fs.readFileSync(path.join(dir, name), "utf8"))).toEqual(["page before", "settled"]);
    expect(session.send).toHaveBeenCalledWith("Page.screencastFrameAck", { sessionId: 3 });
  });

  test("leaves out a frame of the page at another size, and still acknowledges it", async () => {
    const capture = new CdpScreencastCapture({ page, framesDir: dir });
    await capture.start();
    await sendFrame(frame("before", 1920, 1080, 1));
    await sendFrame(frame("enlarged", 3840, 2160, 2));
    await sendFrame(frame("after", 1920, 1080, 3));

    const frames = await capture.stop();
    expect(frames.map(({ index }) => index)).toEqual([1, 2]);
    expect(fs.readdirSync(dir).map((name) => fs.readFileSync(path.join(dir, name), "utf8"))).toEqual(["before", "after"]);
    expect(session.send).toHaveBeenCalledWith("Page.screencastFrameAck", { sessionId: 2 });
  });

  const written = () => fs.readdirSync(dir).map((name) => fs.readFileSync(path.join(dir, name), "utf8"));

  test("keeps no frame at half or double size that a screenshot sends with the page's own size in its metadata", async () => {
    page.screenshot = async (options) => {
      await sendFrame(frame("half size", 1920, 1080, 2, Date.now()));
      await sendFrame(frame("double size", 1920, 1080, 3, Date.now()));
      return options.path;
    };
    const capture = new CdpScreencastCapture({ page, framesDir: dir });
    await capture.start();
    await sendFrame(frame("before", 1920, 1080, 1, Date.now()));
    const paintedDuringTheShot = Date.now() - 1;

    expect(await page.screenshot({ path: "still.png" })).toBe("still.png");
    await sendFrame(frame("late", 1920, 1080, 4, paintedDuringTheShot));
    await sendFrame(frame("after", 1920, 1080, 5, Date.now() + 1));

    const frames = await capture.stop();
    expect(written()).toEqual(["before", "after"]);
    expect(frames.map(({ index }) => index)).toEqual([1, 2]);
    for (const sessionId of [2, 3, 4]) expect(session.send).toHaveBeenCalledWith("Page.screencastFrameAck", { sessionId });
  });

  test("asks a page that stands still for a frame after its screenshot, and one that has left for none", async () => {
    const capture = new CdpScreencastCapture({ page, framesDir: dir });
    await capture.start();
    await page.screenshot();
    expect(page.evaluate.mock.calls.map(([run]) => run)).toEqual([twoFramesDrawn, paintOnce]);
    page.evaluate.mockRejectedValue(new Error("Execution context was destroyed"));
    await expect(page.screenshot()).resolves.toBe("a still");
  });

  test("keeps out the frame that a screenshot sends after it is over, until the page has drawn itself again", async () => {
    let drawn;
    page.evaluate.mockImplementation((run) => (run === twoFramesDrawn ? new Promise((resolve) => (drawn = resolve)) : Promise.resolve()));
    const capture = new CdpScreencastCapture({ page, framesDir: dir });
    await capture.start();
    const shot = page.screenshot();
    await vi.waitFor(() => expect(drawn).toBeTypeOf("function"));
    await sendFrame(frame("the part of the page", 1920, 1080, 1, Date.now() + 1));
    drawn();
    await shot;
    await sendFrame(frame("the page", 1920, 1080, 2, Date.now() + 1));
    expect(written()).toEqual(["the page"]);
  });

  test("writes frames again after a screenshot that fails, and passes its error on", async () => {
    page.screenshot = vi.fn().mockRejectedValue(new Error("Timeout 60000ms exceeded"));
    const capture = new CdpScreencastCapture({ page, framesDir: dir });
    await capture.start();
    await expect(page.screenshot()).rejects.toThrow("Timeout 60000ms exceeded");
    await sendFrame(frame("after", 1920, 1080, 1, Date.now() + 1));
    expect(written()).toEqual(["after"]);
  });

  test("keeps a page held when a screenshot of it ends, and a screenshot's frames out when the page is released", async () => {
    let endScreenshot;
    page.screenshot = () => new Promise((resolve) => (endScreenshot = resolve));
    const capture = new CdpScreencastCapture({ page, framesDir: dir });
    await capture.start();
    capture.hold();
    const held = page.screenshot();
    endScreenshot();
    await held;
    await sendFrame(frame("held", 1920, 1080, 1, Date.now() + 1));
    const released = page.screenshot();
    capture.release(1000);
    await sendFrame(frame("half size", 1920, 1080, 2, Date.now() + 1));
    endScreenshot();
    await released;
    await sendFrame(frame("on show", 1920, 1080, 3, Date.now() + 1));
    expect(written()).toEqual(["on show"]);
  });

  test("guards a page once, however often the recording comes back to it", async () => {
    const other = { ...page, screenshot: vi.fn().mockResolvedValue("another still") };
    const capture = new CdpScreencastCapture({ page, framesDir: dir });
    await capture.start();
    const guarded = page.screenshot;
    await capture.follow(other);
    await capture.follow(page);
    expect(page.screenshot).toBe(guarded);
  });

  test("follows the viewport when a scene changes it", async () => {
    let current = viewport;
    page.viewportSize = () => current;
    const capture = new CdpScreencastCapture({ page, framesDir: dir });
    await capture.start();
    current = { width: 390, height: 844 };
    await sendFrame(frame("old size", 1920, 1080, 1));
    await sendFrame(frame("phone", 390, 844, 2));
    expect(await capture.stop()).toHaveLength(1);
  });
});
