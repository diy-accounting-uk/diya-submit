// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/youtubeRecord.test.js
//
// The day's branch, against a git remote on this computer.

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isVideoSourceFile } from "../../../scripts/lib/video/videoSiteFiles.mjs";
import {
  buildVideos,
  changedFiles,
  checkOutBranch,
  commitMessage,
  PAGE_BUILDERS,
  pickBranch,
} from "../../../scripts/lib/video/youtubeRecord.mjs";

describe("the name of the day's branch", () => {
  test("goes on with the branch until its pull request is merged", () => {
    const merged = new Set();
    const pick = () => pickBranch({ day: "2027-01-05", isMerged: (branch) => merged.has(branch) });
    expect(pick()).toBe("claude/videos-2027-01-05");
    merged.add("claude/videos-2027-01-05");
    expect(pick()).toBe("claude/videos-2027-01-05-2");
    merged.add("claude/videos-2027-01-05-2");
    expect(pick()).toBe("claude/videos-2027-01-05-3");
    expect(() => pickBranch({ day: "2027-01-05", isMerged: () => true })).toThrow(/each of the 9 branches/);
  });
});

describe("the files of a run", () => {
  const BRANCH = "claude/videos-2027-01-05";
  let directory;
  let git;

  const write = (file, text) => {
    const full = path.join(directory, "work", file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  };
  const read = (file) => fs.readFileSync(path.join(directory, "work", file), "utf8");
  const commit = (message) => {
    git("add", "--all");
    git("commit", "--quiet", "-m", message);
    return git("rev-parse", "HEAD").trim();
  };

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "youtube-record-"));
    execFileSync("git", ["init", "--quiet", "--bare", "remote"], { cwd: directory });
    execFileSync("git", ["init", "--quiet", "--initial-branch=main", "work"], { cwd: directory });
    const identity = [
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.com",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
    ];
    git = (...args) =>
      execFileSync("git", [...identity, ...args], {
        cwd: path.join(directory, "work"),
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    git("remote", "add", "origin", path.join(directory, "remote"));
    write("videos/publish.json", "{}");
    write("web/public/guide.html", "guide");
    write("web/public/vat-return-from-a-spreadsheet.html", "page");
    write("mcp/lib/help-index.json", "words");
    write("web/public/videos/publish.json", "{}");
    commit("start");
    git("push", "--quiet", "origin", "main");
  });
  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));

  const pushBranch = (file) => {
    git("switch", "--quiet", "--create", "other");
    write(file, "changed");
    const head = commit("a day's video");
    git("push", "--quiet", "origin", `other:${BRANCH}`);
    git("switch", "--quiet", "main");
    return head;
  };

  test("start a branch at the run's commit when the remote has none", () => {
    const main = git("rev-parse", "main").trim();
    expect(checkOutBranch(BRANCH, { git })).toBe(main);
    expect(git("branch", "--show-current").trim()).toBe(BRANCH);
  });

  test("go on from the branch's last commit, whatever main has gained", () => {
    const head = pushBranch("videos/publish.json");
    write("app/new.js", "main goes on");
    commit("a change of main");
    expect(checkOutBranch(BRANCH, { git })).toBe(head);
    expect(read("videos/publish.json")).toBe("changed");
  });

  test("are refused on a branch that holds another file, before anything of it runs", () => {
    pushBranch("scripts/video-walkthrough.js");
    expect(() => checkOutBranch(BRANCH, { git })).toThrow(/scripts\/video-walkthrough\.js/);
    expect(git("branch", "--show-current").trim()).toBe("main");
  });

  test("keep each video that changes files of the videos alone, the guide with them, and hold one that changes another page", () => {
    const build = ({ script }) => {
      write("web/public/videos/publish.json", `${read("web/public/videos/publish.json")} ${script}`);
      write(`web/public/videos/${script}/a.webp`, "frame");
      if (script === "guided") write("web/public/guide.html", "new guide");
      if (script === "reworded") {
        write("web/public/guide.html", "new words");
        write("mcp/lib/help-index.json", "new words");
      }
      if (script === "paged") write("web/public/vat-return-from-a-spreadsheet.html", "new page");
      if (script === "broken") throw new Error("the picture is blank");
    };
    const log = [];
    const videos = ["tokens", "guided", "reworded", "paged", "broken", "tour"].map((script) => ({ script }));
    expect(buildVideos(videos, { git, build, log: (line) => log.push(line) })).toEqual({
      scripts: ["tokens", "guided", "tour"],
      held: [
        { script: "reworded", files: ["mcp/lib/help-index.json"] },
        { script: "paged", files: ["web/public/vat-return-from-a-spreadsheet.html"] },
        { script: "broken", files: [] },
      ],
    });
    expect(log).toEqual(["broken: the picture is blank"]);
    expect(read("web/public/videos/publish.json")).toBe("{} tokens guided tour");
    expect(read("web/public/guide.html")).toBe("new guide");
    expect(read("web/public/vat-return-from-a-spreadsheet.html")).toBe("page");
    expect(read("mcp/lib/help-index.json")).toBe("words");
    expect(changedFiles({ git }).sort()).toEqual([
      "web/public/guide.html",
      "web/public/videos/guided/a.webp",
      "web/public/videos/publish.json",
      "web/public/videos/tokens/a.webp",
      "web/public/videos/tour/a.webp",
    ]);
  });
});

describe("the page builders", () => {
  test("are scripts of the repository", () => {
    expect(PAGE_BUILDERS.filter((script) => !fs.existsSync(script))).toEqual([]);
  });

  test("build the help index from the guide that was built before it, and that file holds a video", () => {
    const guide = PAGE_BUILDERS.indexOf("scripts/build-static-content.mjs");
    expect(PAGE_BUILDERS.indexOf("scripts/build-mcp-help-index.mjs")).toBeGreaterThan(guide);
    expect(isVideoSourceFile("mcp/lib/help-index.json")).toBe(false);
  });
});

test("the commit names its videos and its run", () => {
  expect(commitMessage(["tokens"], "https://run")).toBe("The site shows the new recording of tokens\n\nAgent-Run: https://run\n");
  expect(commitMessage(["tokens", "tour"], "https://run")).toContain("the new recordings of tokens, tour");
});
