#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/lib/video/youtubeBudget.mjs
//
// What a YouTube Data API call costs, how much of the day's units is used, and whether one more video fits.
// Google counts the units of a project for a day that starts at midnight Pacific time, and counts a
// videos.insert against a limit of its own (https://developers.google.com/youtube/v3/determine_quota_cost).
//
// Usage: node scripts/lib/video/youtubeBudget.mjs
//   QUEUE_UNITS, QUEUE_UPLOADS  what the queue's own list says it spent today
//   USED                        a figure by hand, which can only raise the one that was read
// The job `budget` of youtube-queue.yml runs it with a federated Google sign-in. It prints one notice,
// {"day", "used", "source", "uploads"}, and writes the same values to $GITHUB_OUTPUT. The source is
// "google" when Google's own count was read, and "queue" when it was not.

import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { createGoogleAuthClient, getAccessToken } from "../../../infra/google/lib/googleAuth.js";

export const DAY_UNITS = 10_000;
// Kept for one correction by hand.
export const RESERVE_UNITS = 1_000;
export const UPLOADS_A_DAY = 90;
export const QUOTA_PROJECT = "diyaccounting-ga4";

const WRITE_UNITS = 50;
const CAPTION_UNITS = 400;
const REFUSED_UNITS = 1;
const DAY_TIME_ZONE = "America/Los_Angeles";
const USAGE_METRIC = "serviceruntime.googleapis.com/quota/rate/net_usage";

/** The steps of a video after its upload, in their order. */
export const STEPS = ["captions", "thumbnail", "public", "unlist", "playlist"];
export const UPLOAD_STEPS = ["captions", "thumbnail"];

/** The units of one call of the YouTube Data API. A resumable upload has its own limit, and its bytes cost nothing. */
export function unitsOfCall({ method, url, isRefused = false }) {
  const { pathname } = new URL(url);
  if (pathname === "/upload/youtube/v3/videos") return 0;
  if (isRefused) return REFUSED_UNITS;
  if (pathname === "/upload/youtube/v3/captions") return CAPTION_UNITS;
  if (method === "GET") return pathname === "/youtube/v3/captions" ? WRITE_UNITS : 1;
  return WRITE_UNITS;
}

/**
 * The units that an item's steps need.
 *
 * @param {string[]} left - the steps still to do
 * @param {{hasThumbnail: boolean, isReplacement: boolean, playlists: number, linkedFrom: number}} item - what the
 *   steps meet: an image to send, an old recording to take away, the playlists that hold the video, and the other
 *   videos whose descriptions give the old recording's address
 */
export function unitsOfSteps(left, { hasThumbnail, isReplacement, playlists, linkedFrom }) {
  const units = {
    captions: CAPTION_UNITS,
    thumbnail: hasThumbnail ? WRITE_UNITS : 0,
    public: WRITE_UNITS,
    unlist: isReplacement ? WRITE_UNITS * (1 + linkedFrom) : 0,
    playlist: WRITE_UNITS * playlists * (isReplacement ? 2 : 1),
  };
  return left.reduce((sum, step) => sum + units[step], 0);
}

/** Whether an item that needs `units` can start, with `owed` units still to spend today on videos that are uploaded. */
export function fitsTheDay({ used, owed, units }) {
  return used + owed + units + RESERVE_UNITS <= DAY_UNITS;
}

/** The date of the quota's day, as YYYY-MM-DD. */
export function quotaDay(now) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: DAY_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** The moment at which the quota's day started: midnight of its date in the time zone, whichever offset holds then. */
export function quotaDayStart(now) {
  const day = quotaDay(now);
  const hourThere = new Intl.DateTimeFormat("en-GB", { timeZone: DAY_TIME_ZONE, hour: "2-digit", hourCycle: "h23" });
  const start = [7, 8].map((hour) => new Date(`${day}T0${hour}:00:00Z`)).find((moment) => hourThere.format(moment) === "00");
  if (!start) throw new Error(`no midnight found for ${day} in ${DAY_TIME_ZONE}`);
  return start;
}

/**
 * Google's own count of the project's YouTube calls since the day started, or null when it holds no count at all.
 * Every caller of the project is in it. A point is what was used in its own interval, so the points add up.
 */
export async function readGoogleUsage({ now, accessToken, project = QUOTA_PROJECT, fetchImpl = fetch }) {
  const filter = `metric.type="${USAGE_METRIC}" AND resource.type="consumer_quota" AND resource.labels.service="youtube.googleapis.com"`;
  const byMetric = {};
  let pageToken;
  do {
    const query = new URLSearchParams({
      filter,
      "interval.startTime": quotaDayStart(now).toISOString(),
      "interval.endTime": now.toISOString(),
      "view": "FULL",
      ...(pageToken ? { pageToken } : {}),
    });
    const response = await fetchImpl(`https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${query}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) throw new Error(`Google's count of the units answered ${response.status}`);
    const data = await response.json();
    for (const series of data.timeSeries ?? []) {
      const name = series.metric?.labels?.quota_metric ?? "unnamed";
      const units = (series.points ?? []).reduce((sum, point) => sum + Number(point.value.int64Value), 0);
      byMetric[name] = (byMetric[name] ?? 0) + units;
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  const counts = Object.values(byMetric);
  if (counts.length === 0) return null;
  return { units: counts.reduce((sum, units) => sum + units, 0), byMetric };
}

export function wholeNumber(value, name) {
  if (!/^\d{1,6}$/.test(value ?? "")) throw new Error(`${name} must be a whole number`);
  return Number(value);
}

/**
 * The day's figures: the highest of Google's count, the queue's own sum and the figure by hand.
 *
 * @returns {Promise<{day: string, used: number, source: "google"|"queue", uploads: number}>}
 */
export async function readBudget({ now, queueUnits, queueUploads, usedByHand, readUsage, log = console.log }) {
  let google = null;
  try {
    google = await readUsage();
  } catch (error) {
    log(`::warning::Google's count of the units could not be read (${error.message}), so the queue's own sum is used.`);
  }
  if (google) log(`Google counts ${google.units} units today: ${JSON.stringify(google.byMetric)}`);
  else log("There is no count of Google's for today; the queue's own sum is used.");
  return {
    day: quotaDay(now),
    used: Math.max(google?.units ?? 0, queueUnits, usedByHand),
    source: google ? "google" : "queue",
    uploads: queueUploads,
  };
}

/** One line of JSON as a notice of the run. GitHub reads %, CR and LF in a command as escapes. */
export function noticeOf(value) {
  const text = JSON.stringify(value).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  return `::notice title=youtube-queue::${text}`;
}

export async function main({ env = process.env, now = new Date() } = {}) {
  const budget = await readBudget({
    now,
    queueUnits: wholeNumber(env.QUEUE_UNITS, "queue-units"),
    queueUploads: wholeNumber(env.QUEUE_UPLOADS, "queue-uploads"),
    usedByHand: wholeNumber(env.USED, "used"),
    readUsage: async () => readGoogleUsage({ now, accessToken: await getAccessToken(createGoogleAuthClient()) }),
  });
  console.log(noticeOf(budget));
  fs.appendFileSync(env.GITHUB_OUTPUT, `day=${budget.day}\nused=${budget.used}\nuploads=${budget.uploads}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
