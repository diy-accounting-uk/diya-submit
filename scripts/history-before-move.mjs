// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// This repository started from one commit on 28 December 2026. history-before-move.json holds what
// the build reads from the earlier history: the day each video was first published, the manifest id of
// each recording, and the day each page last changed.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const RECORD_PATH = "scripts/history-before-move.json";

/**
 * @param {string} repositoryRoot
 * @returns {{videoFirstPublished: Object<string, string>, recordedVideos: Object<string, string>, pageLastChanged: Object<string, string>}}
 *   three empty records in a repository that has no such file
 */
export function historyBeforeMove(repositoryRoot) {
  const path = join(repositoryRoot, RECORD_PATH);
  if (!existsSync(path)) return { videoFirstPublished: {}, recordedVideos: {}, pageLastChanged: {} };
  return JSON.parse(readFileSync(path, "utf8"));
}

/** True for a commit with no parent. */
export function isFirstCommit(repositoryRoot, hash) {
  const parents = execFileSync("git", ["-C", repositoryRoot, "log", "-1", "--format=%P", hash], { encoding: "utf8" });
  return parents.trim() === "";
}
