// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/youtubeBudget.test.js

import { describe, expect, test, vi } from "vitest";
import {
  fitsTheDay,
  noticeOf,
  quotaDay,
  quotaDayStart,
  readBudget,
  readGoogleUsage,
  STEPS,
  unitsOfCall,
  unitsOfSteps,
  wholeNumber,
} from "../../../scripts/lib/video/youtubeBudget.mjs";

const API = "https://www.googleapis.com/youtube/v3";
const UPLOAD = "https://www.googleapis.com/upload/youtube/v3";
const usual = { hasThumbnail: true, isReplacement: true, playlists: 1, linkedFrom: 0 };

describe("the units of a call", () => {
  test.each([
    ["POST", `${UPLOAD}/videos?uploadType=resumable`, 0],
    ["PUT", `${UPLOAD}/videos?upload_id=x`, 0],
    ["POST", `${UPLOAD}/captions?part=snippet`, 400],
    ["POST", `${UPLOAD}/thumbnails/set?videoId=x`, 50],
    ["PUT", `${API}/videos?part=status`, 50],
    ["DELETE", `${API}/playlistItems?id=x`, 50],
    ["GET", `${API}/videos?part=status`, 1],
    ["GET", `${API}/captions?videoId=x`, 50],
  ])("%s %s", (method, url, units) => expect(unitsOfCall({ method, url })).toBe(units));

  test("a refused call costs one", () => {
    expect(unitsOfCall({ method: "POST", url: `${UPLOAD}/captions`, isRefused: true })).toBe(1);
  });
});

describe("the units of a video's steps", () => {
  test("are 650 for a new recording of a video, 250 of them after its captions", () => {
    expect(unitsOfSteps(STEPS, usual)).toBe(650);
    expect(unitsOfSteps(["thumbnail", "public", "unlist", "playlist"], usual)).toBe(250);
  });

  test("hold one more write for each description that gives the old address", () => {
    expect(unitsOfSteps(STEPS, { ...usual, linkedFrom: 20 })).toBe(1650);
  });

  test("leave out what a video does not have", () => {
    expect(unitsOfSteps(STEPS, { hasThumbnail: false, isReplacement: false, playlists: 0, linkedFrom: 5 })).toBe(450);
  });
});

describe("whether a video fits the day", () => {
  test("up to the reserve, and not past it", () => {
    expect(fitsTheDay({ used: 8300, owed: 0, units: 650 })).toBe(true);
    expect(fitsTheDay({ used: 8350, owed: 0, units: 650 })).toBe(true);
    expect(fitsTheDay({ used: 8351, owed: 0, units: 650 })).toBe(false);
    expect(fitsTheDay({ used: 8300, owed: 51, units: 650 })).toBe(false);
    expect(fitsTheDay({ used: 9500, owed: 0, units: 650 })).toBe(false);
  });

  test("13 new recordings fit a day", () => {
    let used = 0;
    let videos = 0;
    while (fitsTheDay({ used, owed: 0, units: 650 })) {
      used += 650;
      videos += 1;
    }
    expect(videos).toBe(13);
  });
});

describe("the quota's day", () => {
  test.each([
    ["2027-01-05T07:59:59Z", "2027-01-04", "2027-01-04T08:00:00.000Z"],
    ["2027-01-05T08:00:00Z", "2027-01-05", "2027-01-05T08:00:00.000Z"],
    ["2027-07-01T06:59:59Z", "2027-06-30", "2027-06-30T07:00:00.000Z"],
    ["2027-07-01T07:00:00Z", "2027-07-01", "2027-07-01T07:00:00.000Z"],
    ["2027-03-14T20:00:00Z", "2027-03-14", "2027-03-14T08:00:00.000Z"],
    ["2027-11-07T20:00:00Z", "2027-11-07", "2027-11-07T07:00:00.000Z"],
  ])("%s is in %s, which started at %s", (now, day, start) => {
    expect(quotaDay(new Date(now))).toBe(day);
    expect(quotaDayStart(new Date(now)).toISOString()).toBe(start);
  });
});

const now = new Date("2027-01-05T15:00:00Z");
const series = (name, ...values) => ({
  metric: { labels: { quota_metric: name } },
  points: values.map((value) => ({ value: { int64Value: String(value) } })),
});

describe("Google's count", () => {
  test("adds the points of every page, since the day started", async () => {
    const pages = [
      { timeSeries: [series("default", 400, 50)], nextPageToken: "two" },
      { timeSeries: [series("default", 1), series("other", 3)] },
    ];
    const urls = [];
    const fetchImpl = async (url, { headers }) => {
      urls.push(new URL(url));
      expect(headers.Authorization).toBe("Bearer token");
      return { ok: true, json: async () => pages[urls.length - 1] };
    };
    expect(await readGoogleUsage({ now, accessToken: "token", fetchImpl })).toEqual({ units: 454, byMetric: { default: 451, other: 3 } });
    expect(urls[0].searchParams.get("interval.startTime")).toBe("2027-01-05T08:00:00.000Z");
    expect(urls[0].searchParams.get("filter")).toContain('resource.labels.service="youtube.googleapis.com"');
    expect(urls[1].searchParams.get("pageToken")).toBe("two");
  });

  test("is nothing when Google holds no count, and an error when it refuses", async () => {
    expect(await readGoogleUsage({ now, accessToken: "t", fetchImpl: async () => ({ ok: true, json: async () => ({}) }) })).toBeNull();
    await expect(readGoogleUsage({ now, accessToken: "t", fetchImpl: async () => ({ ok: false, status: 403 }) })).rejects.toThrow("403");
  });
});

describe("the budget", () => {
  const read = (input) => readBudget({ now, queueUnits: 0, queueUploads: 2, usedByHand: 0, log: () => {}, ...input });
  const google = (units) => async () => ({ units, byMetric: {} });

  test("takes the highest of the three figures", async () => {
    expect(await read({ readUsage: google(700), queueUnits: 650 })).toEqual({ day: "2027-01-05", used: 700, source: "google", uploads: 2 });
    expect((await read({ readUsage: google(700), queueUnits: 1300 })).used).toBe(1300);
    expect((await read({ readUsage: google(700), usedByHand: 9500 })).used).toBe(9500);
    expect((await read({ readUsage: google(700), usedByHand: 5 })).used).toBe(700);
  });

  test("uses the queue's sum when Google's count is not read, and says so", async () => {
    const log = vi.fn();
    const readUsage = async () => {
      throw new Error("Google's count of the units answered 403");
    };
    expect(await read({ readUsage, queueUnits: 650, log })).toMatchObject({ used: 650, source: "queue" });
    expect(log.mock.calls.flat().join("\n")).toMatch(/::warning::.*403/);
    expect(await read({ readUsage: async () => null, queueUnits: 50 })).toMatchObject({ used: 50, source: "queue" });
  });

  test("is one line of the log", () => {
    expect(noticeOf({ text: "50%\n" })).toBe('::notice title=youtube-queue::{"text":"50%25\\n"}');
  });

  test.each(["", "-1", "1.5", "9e9", "1;ls", undefined])("refuses %s as a figure", (value) => {
    expect(() => wholeNumber(value, "used")).toThrow(/used must be a whole number/);
  });
});
