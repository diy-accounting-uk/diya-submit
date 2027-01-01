// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/lib/video/pipelineVersion.js
//
// The version of the capture pipeline that produced a recording. Bump PIPELINE_VERSION in the
// same commit as any change to what a recording looks or sounds like (resolution, encoding,
// overlays, captions, narration, timing). site-video-capture.js writes it into
// <script>.manifest.json beside the mp4, video:publish copies it onto the videos/publish.json
// entry, and video:stale lists every published entry recorded by an older pipeline. The manifest also
// names the commit that the recorded site served and the commit of the recorder.

import { execFileSync } from "node:child_process";
import fs from "node:fs";

export const PIPELINE_VERSION = 13;

export function manifestPathFor(videoFile) {
  if (!videoFile.endsWith(".mp4")) throw new Error(`${videoFile} is not an .mp4 file`);
  return videoFile.replace(/\.mp4$/, ".manifest.json");
}

const COMMIT = /^[0-9a-f]{40}$/;

/**
 * The commit that a deployed site says it serves, or null when its version file names none. A site that
 * does not answer at all throws.
 */
export async function readSiteCommit(baseUrl, fetchImpl = fetch) {
  const url = new URL("/submit.version.txt", baseUrl).href;
  const response = await fetchImpl(url, { cache: "no-store", signal: AbortSignal.timeout(20000) });
  const answer = response.ok ? (await response.text()).trim() : `HTTP ${response.status}`;
  if (COMMIT.test(answer)) return answer;
  console.warn(`${url} names no commit: ${answer.slice(0, 60)}`);
  return null;
}

/** The commit of the checkout that records. In a workflow's container git refuses the checkout, whose owner is another user. */
export function recorderCommitFrom(env) {
  return env.GITHUB_SHA || execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
}

/**
 * How a run learns the commit of what it records: a site that this machine serves has the recorder's commit, a tool on this
 * machine has none, and a deployed site is asked.
 */
export function siteCommitReader({ servesSite, recordsTool, baseUrl, recorderCommit, fetchImpl }) {
  if (servesSite) return async () => recorderCommit;
  if (recordsTool) return async () => null;
  return () => readSiteCommit(baseUrl, fetchImpl);
}

/** The line that gives a run's result to the program that asked for it, as an annotation of the run. */
export function captureNotice(result) {
  const message = JSON.stringify(result).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  return `::notice title=video-capture::${message}`;
}

export function buildCaptureManifest({
  scriptName,
  pipelineVersion = PIPELINE_VERSION,
  phone = false,
  environment,
  siteCommit,
  recorderCommit,
  recordedAt,
}) {
  return { script: scriptName, pipelineVersion, phone, environment, siteCommit, recorderCommit, recordedAt };
}

export function writeCaptureManifest(filePath, manifest) {
  fs.writeFileSync(filePath, JSON.stringify(manifest, null, 2) + "\n");
}

export function readPipelineVersion(videoFile) {
  const manifestPath = manifestPathFor(videoFile);
  if (!fs.existsSync(manifestPath)) throw new Error(`capture manifest not found: ${manifestPath}`);
  const { pipelineVersion } = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!Number.isInteger(pipelineVersion)) throw new Error(`${manifestPath} has no integer pipelineVersion`);
  return pipelineVersion;
}

/**
 * The publish:true entries whose recording predates the current pipeline. An entry without a
 * pipelineVersion is an error, not a stale entry: every published entry records how it was made.
 */
export function findStaleEntries(list, currentVersion = PIPELINE_VERSION) {
  const published = list.videos.filter((entry) => entry.publish === true);
  const unversioned = published.filter((entry) => !Number.isInteger(entry.pipelineVersion));
  if (unversioned.length > 0) {
    throw new Error(`videos/publish.json entries without a pipelineVersion: ${unversioned.map((entry) => entry.id).join(", ")}`);
  }
  return published.filter((entry) => entry.pipelineVersion < currentVersion);
}
