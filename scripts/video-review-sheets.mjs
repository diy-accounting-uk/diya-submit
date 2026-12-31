#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability OPS-233 Cut a recorded video into review sheets
// - **Use when:** a recorded product video needs its look review, by readers who have no mp4 player.
// - **Does:** video-review-sheets.mjs takes 2 pictures a second from a recording's mp4, keeps each one that differs from the one before, and tiles four to a sheet with ffmpeg-static. It writes 01.jpg and on, an index.txt with the time and the spoken words of each picture, and copies of the vtt and the capture manifest. On GitHub it writes the run's video-capture notice. video-capture.yml uploads the folder as the artifact video-review-<script>.
// - **Run:** `node scripts/video-review-sheets.mjs target/videos/<name> --out target/video-review/<name>`
// - **Entry:** `scripts/video-review-sheets.mjs`
// - **Files:** scripts/video-review-sheets.mjs, app/unit-tests/video/videoReviewSheets.test.js
// - **Keywords:** video review, review sheets, contact sheet, look review, ffmpeg tile, mpdecimate, two readers
// - **Related:** DEV-40, DEV-46
// @end-capability

// scripts/video-review-sheets.mjs

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveFfmpegBinary } from "./lib/video/encode.js";
import { captureNotice } from "./lib/video/pipelineVersion.js";

const PLACES = ["top left", "top right", "bottom left", "bottom right"];

// Two pictures a second, less each one that looks like the last one kept. showinfo prints the time of each kept
// picture. A still page gives a picture every ten seconds. The last sheet can hold fewer than four.
const SHEET_FILTER = [
  "fps=2",
  "scale=980:-2",
  "mpdecimate=max=20:hi=12800:lo=320:frac=0.008",
  "showinfo",
  "tile=2x2:margin=4:padding=8:color=0x888888",
].join(",");

function secondsOf(clock) {
  return clock.split(":").reduce((seconds, part) => seconds * 60 + Number(part), 0);
}

export function parseCues(vtt) {
  return [...vtt.matchAll(/(\S+) --> (\S+)[^\n]*\n((?:[^\n]+\n?)+)/g)].map(([, start, end, text]) => ({
    start: secondsOf(start),
    end: secondsOf(end),
    text: text.trim().replace(/\s+/g, " "),
  }));
}

export function sheetFileName(index, sheetCount) {
  return `${String(index + 1).padStart(sheetCount < 100 ? 2 : 3, "0")}.jpg`;
}

export function buildIndex(times, cues) {
  const sheetCount = Math.ceil(times.length / PLACES.length);
  const lines = times.flatMap((time, index) => {
    const place = index % PLACES.length;
    const said = cues.findLast((cue) => cue.start <= time && time <= cue.end);
    const picture = `  ${PLACES[place]} ${time.toFixed(1)}s: ${said ? said.text : "(silence)"}`;
    return place === 0 ? [sheetFileName(index / PLACES.length, sheetCount), picture] : [picture];
  });
  return `${lines.join("\n")}\n`;
}

/** Cuts the recording in a capture's output folder. Answers its manifest and the count of sheets. */
export function cutReviewSheets(recordingDir, outDir) {
  const manifests = fs.readdirSync(recordingDir).filter((file) => file.endsWith(".manifest.json"));
  if (manifests.length !== 1) throw new Error(`${recordingDir} has ${manifests.length} capture manifests, not one`);
  const manifest = JSON.parse(fs.readFileSync(path.join(recordingDir, manifests[0]), "utf8"));
  const vttFile = `${manifest.script}.vtt`;

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const ffmpeg = spawnSync(
    resolveFfmpegBinary(),
    [
      ...["-hide_banner", "-nostats", "-i", path.join(recordingDir, `${manifest.script}.mp4`), "-an"],
      ...["-vf", SHEET_FILTER, "-fps_mode", "passthrough", "-q:v", "3", path.join(outDir, "cut-%05d.jpg")],
    ],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  if (ffmpeg.error) throw ffmpeg.error;
  if (ffmpeg.status !== 0) throw new Error(`ffmpeg exited ${ffmpeg.status}\n${ffmpeg.stderr.slice(-2000)}`);

  const times = [...ffmpeg.stderr.matchAll(/pts_time:([\d.]+)/g)].map(([, time]) => Number(time));
  const cut = fs.readdirSync(outDir).sort();
  if (cut.length === 0 || cut.length !== Math.ceil(times.length / PLACES.length)) {
    throw new Error(`${cut.length} sheets were cut for ${times.length} pictures`);
  }
  cut.forEach((file, index) => fs.renameSync(path.join(outDir, file), path.join(outDir, sheetFileName(index, cut.length))));
  fs.writeFileSync(path.join(outDir, "index.txt"), buildIndex(times, parseCues(fs.readFileSync(path.join(recordingDir, vttFile), "utf8"))));
  for (const file of [vttFile, manifests[0]]) fs.copyFileSync(path.join(recordingDir, file), path.join(outDir, file));
  return { manifest, pictures: times.length, sheets: cut.length };
}

function main(argv) {
  const [recordingDir, outFlag, outDir] = argv;
  if (!recordingDir || outFlag !== "--out" || !outDir) {
    console.error("Usage: node scripts/video-review-sheets.mjs <recording folder> --out <folder>");
    process.exit(2);
  }
  const { manifest, pictures, sheets } = cutReviewSheets(recordingDir, outDir);
  console.log(`${pictures} pictures on ${sheets} sheets in ${outDir}`);
  if (process.env.GITHUB_ACTIONS) {
    const { script, environment, siteCommit, recorderCommit, recordedAt } = manifest;
    console.log(captureNotice({ script, environment, siteCommit, recorderCommit, recordedAt, sheets }));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
