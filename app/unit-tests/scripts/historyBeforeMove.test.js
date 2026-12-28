// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// The dates that the build reads from git history: this repository's first commit answers from the
// record of before it, and a later commit answers for itself.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { videoFirstPublishedDates } from "../../../scripts/publish-content.mjs";
import { pageLastCommitDate } from "../../../scripts/publish-sitemap.mjs";
import { readRecordedIds } from "../../../scripts/video-embed-check.js";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const RECORD = {
  videoFirstPublished: { earlier1: "2026-05-01", replaced: "2026-04-01" },
  recordedVideos: { earlier1: "first", replaced: "first" },
  pageLastChanged: { "a.html": "2026-06-02", "b.html": "2026-06-03" },
};

let root;
const write = (path, text) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const manifest = (...videos) =>
  JSON.stringify({ videos: videos.map(([id, videoId]) => ({ id, title: `The title of ${id}`, group: "vat", videoId })) }, null, 2);
const commit = (day) => {
  const at = `${day}T12:00:00Z`;
  const env = { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at };
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { env, stdio: "pipe" });
  git("add", "-A");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "-c",
    "commit.gpgsign=false",
    "-c",
    "core.hooksPath=/dev/null",
    "commit",
    "-qm",
    day,
  );
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "history-before-move-"));
  execFileSync("git", ["-C", root, "init", "-q", "-b", "main"]);
  write("videos/publish.json", manifest(["first", "earlier1"]));
  write("web/public/a.html", "a");
  write("web/public/b.html", "b");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("with the record of before the first commit", () => {
  beforeEach(() => {
    write("scripts/history-before-move.json", JSON.stringify(RECORD));
    commit("2026-12-28");
  });

  it("dates each earlier video from the record and each new one from its own commit", () => {
    write("videos/publish.json", manifest(["first", "earlier1"], ["second", "later123"]));
    commit("2027-01-10");
    expect(Object.fromEntries(videoFirstPublishedDates(root))).toEqual({ ...RECORD.videoFirstPublished, later123: "2027-01-10" });
  });

  it("dates an unchanged page from the record and a changed one from its own commit", () => {
    write("web/public/b.html", "b2");
    commit("2027-01-11");
    expect(pageLastCommitDate("a.html", root)).toBe("2026-06-02");
    expect(pageLastCommitDate("b.html", root)).toBe("2027-01-11");
  });

  it("keeps the recordings that only the earlier history names", () => {
    write("videos/publish.json", manifest(["first", "later123"]));
    commit("2027-01-12");
    expect(Object.fromEntries(readRecordedIds(root))).toEqual({ earlier1: "first", replaced: "first", later123: "first" });
  });
});

describe("with no record", () => {
  it("reads the day of the commit that added each video, and never a hunk line of the patch", () => {
    commit("2026-07-01");
    write("videos/publish.json", manifest(["zeroth", "newer456"], ["first", "earlier1"]));
    commit("2026-07-02");
    expect(Object.fromEntries(videoFirstPublishedDates(root))).toEqual({ earlier1: "2026-07-01", newer456: "2026-07-02" });
  });
});

describe("this repository's record", () => {
  it("holds a day for each video and page", () => {
    const record = JSON.parse(readFileSync(join(REPOSITORY_ROOT, "scripts/history-before-move.json"), "utf8"));
    const days = [...Object.values(record.videoFirstPublished), ...Object.values(record.pageLastChanged)];
    expect(days.length).toBeGreaterThan(500);
    expect(days.filter((day) => !/^\d{4}-\d{2}-\d{2}$/.test(day))).toEqual([]);
  });
});
