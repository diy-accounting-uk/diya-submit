#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/lib/video/youtubeRecord.mjs
//
// Puts the videos that youtube-queue.yml uploaded into the lists and pages of the repository, on the day's
// branch claude/videos-<day>: each video's id, recording and chapters, the frames of its walkthrough, and the
// pages that copy them. It leaves the files in the working tree, for scripts/github-api-commit.sh.
//
// The branch takes files of the videos and no other (isVideoSourceFile). A video whose recording changes
// another file, such as another page of the site, is held, and so is one whose build fails: its files go back to what
// they were, the notice names it with those files, and the run ends red. The other videos go on the branch.
//
// Usage: node scripts/lib/video/youtubeRecord.mjs
//   RECORDABLE         the videos, as the job `youtube` gives them
//   DAY                the quota's day
//   GITHUB_REPOSITORY, GITHUB_OUTPUT and STATE_FILE; GH_TOKEN reads runs and pull requests

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { loadPublishList, PUBLISH_LIST_PATH, savePublishList } from "../../youtube-upload.js";
import { copyVideosManifest } from "../../copy-videos-manifest.js";
import { readPipelineVersion } from "./pipelineVersion.js";
import { isVideoSourceFile } from "./videoSiteFiles.mjs";
import { captureRecordings, PROOF_LIST_PATH, withRecording } from "./youtubeQueue.mjs";

const BRANCHES_A_DAY = 9;

// build-marketing-site.mjs is not here: it reads a repository beside this one, and only the words of the list.
export const PAGE_BUILDERS = [
  "scripts/build-mtd-calendar.mjs",
  "scripts/build-filing-pages.mjs",
  "scripts/build-static-content.mjs",
  // Its file goes live with a release, so a video whose words change it is held.
  "scripts/build-mcp-help-index.mjs",
  "scripts/build-go-links.mjs",
  "scripts/build-watch-links.mjs",
  "scripts/build-welsh-pages.mjs",
];

const command =
  (name) =>
  (...args) =>
    execFileSync(name, args, { encoding: "utf8", maxBuffer: 1 << 26 });

/** The day's branch: the first of its names that no merged pull request has used. */
export function pickBranch({ day, isMerged }) {
  for (let number = 1; number <= BRANCHES_A_DAY; number += 1) {
    const branch = `claude/videos-${day}${number === 1 ? "" : `-${number}`}`;
    if (!isMerged(branch)) return branch;
  }
  throw new Error(`each of the ${BRANCHES_A_DAY} branches of ${day} is merged`);
}

function linesOf(text) {
  return text.split("\0").filter(Boolean);
}

/**
 * Checks out the branch, or makes it from the commit that the run is on. What an existing branch holds beyond
 * main is read first, because the next commands run from its files: a branch with any other file is refused.
 *
 * @returns {string} the commit that the new commit goes on
 */
export function checkOutBranch(branch, { git = command("git") } = {}) {
  if (git("ls-remote", "origin", `refs/heads/${branch}`).trim() === "") {
    git("switch", "--create", branch);
    return git("rev-parse", "HEAD").trim();
  }
  const remote = `refs/remotes/origin/${branch}`;
  git("fetch", "origin", `+refs/heads/${branch}:${remote}`);
  const others = linesOf(git("diff", "--name-only", "--no-renames", "-z", `HEAD...${remote}`)).filter((file) => !isVideoSourceFile(file));
  if (others.length > 0) throw new Error(`${branch} holds a file that is no file of the videos: ${others.join(", ")}`);
  git("switch", "--force-create", branch, remote);
  return git("rev-parse", "HEAD").trim();
}

/** The files that differ from the last commit, new ones included. */
export function changedFiles({ git = command("git") } = {}) {
  return [
    ...linesOf(git("diff", "HEAD", "--name-only", "--no-renames", "-z")),
    ...linesOf(git("ls-files", "--others", "--exclude-standard", "-z")),
  ];
}

/** Writes one video into its list and builds what the site shows of it. */
function buildVideo(video, { recordings, node }) {
  const { script, run, videoId, artifact, proof } = video;
  recordings.download({ run, artifact, script });
  const listPath = proof ? PROOF_LIST_PATH : PUBLISH_LIST_PATH;
  const list = loadPublishList(listPath);
  if (!list.videos.some(({ id }) => id === script)) throw new Error(`${script} is not in ${listPath}`);
  const pipelineVersion = readPipelineVersion(`target/videos/${artifact}/${script}.mp4`);
  const videos = list.videos.map((entry) =>
    entry.id === script ? withRecording(entry, { run, artifact, pipelineVersion, videoId }, console.log) : entry,
  );
  savePublishList({ ...list, videos }, listPath);
  if (proof) return;
  copyVideosManifest();
  node("scripts/video-walkthrough.js", "--id", script);
  for (const builder of PAGE_BUILDERS) node(builder);
}

/**
 * Builds each video in turn on top of the ones before it. One that changes a file that is no file of the
 * videos, or whose build fails, is taken out again.
 *
 * @returns {{scripts: string[], held: Array<{script: string, files: string[]}>}}
 */
export function buildVideos(videos, { git = command("git"), build, log = console.log }) {
  const scripts = [];
  const held = [];
  for (const video of videos) {
    let failure = null;
    try {
      build(video);
    } catch (error) {
      failure = error;
      log(`${video.script}: ${error.message}`);
    }
    const files = changedFiles({ git }).filter((file) => !isVideoSourceFile(file));
    if (!failure && files.length === 0) {
      git("add", "--all");
      scripts.push(video.script);
      continue;
    }
    held.push({ script: video.script, files });
    git("restore", "--worktree", "--", ".");
    git("clean", "--force", "-d", "--quiet", "--", "videos", "web/public");
  }
  return { scripts, held };
}

export function commitMessage(scripts, runUrl) {
  return `The site shows ${scripts.length === 1 ? "the new recording" : "the new recordings"} of ${scripts.join(", ")}\n\nAgent-Run: ${runUrl}\n`;
}

export function main({ env = process.env, log = console.log } = {}) {
  const git = command("git");
  const gh = command("gh");
  const repository = env.GITHUB_REPOSITORY;
  const [owner] = repository.split("/");
  const isMerged = (branch) =>
    JSON.parse(gh("api", `repos/${repository}/pulls?state=closed&per_page=100&head=${owner}:${branch}`)).some((pull) => pull.merged_at);
  const branch = pickBranch({ day: env.DAY, isMerged });
  const base = checkOutBranch(branch, { git });
  const recordings = captureRecordings({ repository });
  const node = (...args) => execFileSync("node", args, { stdio: "inherit" });
  const { scripts, held } = buildVideos(JSON.parse(env.RECORDABLE), { git, build: (video) => buildVideo(video, { recordings, node }) });
  const hasCommit = scripts.length > 0 && changedFiles({ git }).length > 0;
  for (const { script, files } of held)
    log(`${script} is held: ${files.length ? `it also changes ${files.join(", ")}` : "its build failed"}`);
  if (scripts.length > 0 && !hasCommit) log(`${branch} already holds ${scripts.join(", ")}`);
  fs.writeFileSync(env.STATE_FILE, JSON.stringify({ branch, commit: null, scripts, ...(held.length > 0 ? { held } : {}) }));
  if (hasCommit) {
    fs.writeFileSync(env.MESSAGE_FILE, commitMessage(scripts, `${env.GITHUB_SERVER_URL}/${repository}/actions/runs/${env.GITHUB_RUN_ID}`));
  }
  fs.appendFileSync(env.GITHUB_OUTPUT, `branch=${branch}\nbase=${base}\nhas-commit=${hasCommit}\nheld=${held.length}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
