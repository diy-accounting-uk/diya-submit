// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/videoReviewSheets.test.js

import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveFfmpegBinary } from "../../../scripts/lib/video/encode.js";
import { buildIndex, cutReviewSheets, parseCues, sheetFileName } from "../../../scripts/video-review-sheets.mjs";

const COLOURS = ["red", "green", "blue", "yellow", "black"];
const SECONDS_EACH = 2;
const MANIFEST = {
  script: "colours",
  pipelineVersion: 13,
  phone: false,
  environment: "simulator",
  siteCommit: "a".repeat(40),
  recorderCommit: "a".repeat(40),
  recordedAt: "2026-05-01T10:00:00.000Z",
};
const VTT = `WEBVTT

1
00:00:00.000 --> 00:00:01.500
This page is red.

2
00:00:03.900 --> 00:00:05.000
This page is blue, and
its words are on two lines.
`;

function ffmpeg(...args) {
  const result = spawnSync(resolveFfmpegBinary(), ["-hide_banner", "-y", ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr);
}

function middleOfPlace(sheet, place) {
  const raw = `${sheet}.${place.replace(" ", "-")}.rgb`;
  const [row, column] = place.split(" ");
  ffmpeg(
    ...["-i", sheet, "-vf", `crop=2:2:iw*${column === "left" ? 0.25 : 0.75}:ih*${row === "top" ? 0.25 : 0.75}`],
    ...["-f", "rawvideo", "-pix_fmt", "rgb24", raw],
  );
  return [...fs.readFileSync(raw).subarray(0, 3)];
}

describe("cutReviewSheets on a recording of five pages", () => {
  let work;
  let recording;
  let out;
  let result;

  beforeAll(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), "review-sheets-"));
    recording = path.join(work, "recording");
    out = path.join(work, "review");
    fs.mkdirSync(recording);
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, "09.jpg"), "a sheet of an earlier cut");
    ffmpeg(
      ...COLOURS.flatMap((colour) => ["-f", "lavfi", "-i", `color=c=${colour}:s=320x180:r=30:d=${SECONDS_EACH}`]),
      ...["-filter_complex", `concat=n=${COLOURS.length}:v=1:a=0`, "-pix_fmt", "yuv420p", path.join(recording, "colours.mp4")],
    );
    fs.writeFileSync(path.join(recording, "colours.vtt"), VTT);
    fs.writeFileSync(path.join(recording, "colours.manifest.json"), JSON.stringify(MANIFEST));
    result = cutReviewSheets(recording, out);
  }, 60000);

  afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

  test("puts each page that differs on a sheet once, four to a sheet", () => {
    expect(result).toEqual({ manifest: MANIFEST, pictures: 5, sheets: 2 });
    expect(fs.readdirSync(out).sort()).toEqual(["01.jpg", "02.jpg", "colours.manifest.json", "colours.vtt", "index.txt"]);
  });

  test("gives the time and the spoken words of each place", () => {
    expect(fs.readFileSync(path.join(out, "index.txt"), "utf8")).toBe(`01.jpg
  top left 0.0s: This page is red.
  top right 2.0s: (silence)
  bottom left 4.0s: This page is blue, and its words are on two lines.
  bottom right 6.0s: (silence)
02.jpg
  top left 8.0s: (silence)
`);
  });

  test("draws the pictures in the places that the index names", () => {
    const [red, , blue] = ["top left", "top right", "bottom left"].map((place) => middleOfPlace(path.join(out, "01.jpg"), place));
    expect(red[0]).toBeGreaterThan(200);
    expect(red[2]).toBeLessThan(60);
    expect(blue[2]).toBeGreaterThan(200);
    expect(blue[0]).toBeLessThan(60);
    const [black, empty] = ["top left", "bottom right"].map((place) => middleOfPlace(path.join(out, "02.jpg"), place));
    expect(Math.max(...black)).toBeLessThan(30);
    expect(Math.min(...empty)).toBeGreaterThan(110);
  });

  test("a recording with no mp4 fails", () => {
    const empty = path.join(work, "empty");
    fs.mkdirSync(empty);
    fs.writeFileSync(path.join(empty, "colours.manifest.json"), JSON.stringify(MANIFEST));
    fs.writeFileSync(path.join(empty, "colours.vtt"), VTT);
    expect(() => cutReviewSheets(empty, path.join(work, "none"))).toThrow(/ffmpeg exited/);
  });
});

describe("the index", () => {
  test("numbers have two digits up to 99 sheets and three from 100", () => {
    expect(sheetFileName(8, 99)).toBe("09.jpg");
    expect(sheetFileName(8, 100)).toBe("009.jpg");
    expect(sheetFileName(99, 100)).toBe("100.jpg");
    const times = Array.from({ length: 397 }, (_, index) => index / 2);
    expect(buildIndex(times, []).split("\n")[0]).toBe("001.jpg");
  });

  test("a time past the hour is read in seconds", () => {
    expect(parseCues("WEBVTT\n\n01:01:01.500 --> 01:01:02.000\nLate.\n")).toEqual([{ start: 3661.5, end: 3662, text: "Late." }]);
  });
});
