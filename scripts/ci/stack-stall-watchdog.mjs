#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability OPS-148 Stop a stack deploy that stalls
// - **Use when:** a `cdk deploy` job sits for an hour with one resource CREATE_IN_PROGRESS, or before it makes a change set, and the log shows nothing.
// - **Does:** stack-stall-watchdog.mjs polls CloudFormation every 60 s while `cdk deploy` runs. It stops the deploy process group in two cases. In the first, one resource has been CREATE_IN_PROGRESS or UPDATE_IN_PROGRESS with no PhysicalResourceId for 15 minutes, and no resource of its stack changed state in that time. In the second, 15 minutes have passed since the deploy started, and no stack of the deploy has a new event, change set or changed resource. It prints the reason to the log and the step summary, and writes it to the marker file. A read that AWS refuses is logged once and never stops a deploy.
// - **Run:** `node scripts/ci/stack-stall-watchdog.mjs --stacks "<name> <name>" --regions "eu-west-2 us-east-1" --assembly <cdk output folder> --started-at <epoch ms> --kill-group <pid> --marker <file>`
// - **Entry:** `scripts/ci/stack-stall-watchdog.mjs`
// - **Files:** scripts/ci/stack-stall-watchdog.mjs, scripts/ci/deploy-stacks.mjs, scripts/ci/cdk-deploy-watched.sh, app/unit-tests/scripts/stackStallWatchdog.test.js
// - **Keywords:** stall, watchdog, CREATE_IN_PROGRESS, PhysicalResourceId, cdk deploy, ExpiredToken, alarm stall, change set, hang
// - **Related:** OPS-124, OPS-228
// @end-capability

import { spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs, splitNames, stacksOfDeploy } from "./deploy-stacks.mjs";

export const POLL_INTERVAL_MS = 60 * 1000;
export const STALL_THRESHOLD_MS = 15 * 60 * 1000;

const IN_PROGRESS = new Set(["CREATE_IN_PROGRESS", "UPDATE_IN_PROGRESS"]);

/** The resources that have started and have no physical id yet. */
export function unidentifiedInProgress(resources) {
  return resources.filter((r) => IN_PROGRESS.has(r.ResourceStatus) && !r.PhysicalResourceId);
}

/** One string that changes whenever any resource changes status or gains a physical id. */
export function stateSignature(resources) {
  return resources
    .map((r) => `${r.LogicalResourceId}|${r.ResourceStatus}|${r.PhysicalResourceId ? "id" : "-"}`)
    .sort()
    .join("\n");
}

/**
 * Pure decision step. `previous` is the value this function returned last time (or undefined).
 * Returns { signature, since, stalled } where `stalled` lists the resources that have been
 * unidentified and in progress, with no other resource changing state, for the threshold.
 */
export function observe(previous, resources, nowMs, thresholdMs = STALL_THRESHOLD_MS) {
  const signature = stateSignature(resources);
  const candidates = unidentifiedInProgress(resources);
  if (!previous || previous.signature !== signature || candidates.length === 0) {
    return { signature, since: nowMs, stalled: [] };
  }
  const stalled = nowMs - previous.since >= thresholdMs ? candidates : [];
  return { signature, since: previous.since, stalled };
}

export function describeStall(stackName, region, stalled, minutes) {
  return stalled.map(
    (r) =>
      `Stack ${stackName} (${region}): ${r.LogicalResourceId} (${r.ResourceType}) has been ${r.ResourceStatus} with no physical id for ${minutes} minutes and no other resource changed state.`,
  );
}

/** Whether a stack has a change set, an event or a changed resource from the start of the deploy or later. */
export function changedSince(startMs, { changeSets = [], events = [], resources = [] }) {
  return [
    ...changeSets.map((changeSet) => changeSet.CreationTime),
    ...events.map((event) => event.Timestamp),
    ...resources.map((resource) => resource.LastUpdatedTimestamp),
  ].some((time) => new Date(time).getTime() >= startMs);
}

/** A deploy that has changed nothing is stalled only when every read of this poll was answered. */
export function hasMadeNoChange({ startMs, nowMs, started, allRead, thresholdMs = STALL_THRESHOLD_MS }) {
  return !started && allRead && nowMs - startMs >= thresholdMs;
}

export function describeNoChange(stackNames, minutes) {
  return `No stack of the deploy (${stackNames.join(", ")}) has a new event, a new change set or a changed resource ${minutes} minutes after the deploy started.`;
}

const READ_TIMEOUT_MS = 60 * 1000;
const reportedReads = new Set();

// The items of one CloudFormation read: none for a stack that does not exist, undefined when the read failed.
function read(operation, key, stackName, region, ...options) {
  const result = spawnSync(
    "aws",
    ["cloudformation", operation, "--region", region, "--stack-name", stackName, "--output", "json", ...options],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: READ_TIMEOUT_MS },
  );
  if (result.status === 0) return JSON.parse(result.stdout)[key] ?? [];
  const reason = (result.stderr || result.error?.message || "no answer").trim();
  if (/does not exist/.test(reason)) return [];
  if (!reportedReads.has(operation)) {
    reportedReads.add(operation);
    console.error(`::warning::The stall watchdog cannot use ${operation}, and a failed read never stops a deploy: ${reason}`);
  }
  return undefined;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function stopDeploy(lines, { killGroup, marker }) {
  for (const line of lines) console.error(`::error::${line}`);
  writeFileSync(marker, lines.join("\n") + "\n");
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Stack stall\n\n${lines.map((l) => `- ${l}`).join("\n")}\n`);
  }
  try {
    process.kill(-killGroup, "SIGTERM");
  } catch {
    process.kill(killGroup, "SIGTERM");
  }
  process.exit(3);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const startMs = Number(args["started-at"]);
  const names = splitNames(args.stacks);
  const regions = splitNames(args.regions);
  const deploy = { killGroup: Number(args["kill-group"]), marker: args.marker };
  const intervalMs = Number(args["interval-ms"] ?? POLL_INTERVAL_MS);
  const thresholdMs = Number(args["threshold-ms"] ?? STALL_THRESHOLD_MS);
  const minutes = Math.round(thresholdMs / 60000);
  if (names.length === 0 || regions.length === 0 || !startMs || !deploy.marker || !deploy.killGroup) {
    console.error(
      'Usage: stack-stall-watchdog.mjs --stacks "<names>" --regions "<regions>" [--assembly <folder>] --started-at <epoch ms> --kill-group <pid> --marker <file>',
    );
    process.exit(2);
  }
  const previous = {};
  let started = false;
  for (;;) {
    sleep(intervalMs);
    // A change that comes after a stack was read is not in this round, so the round speaks for the time before its reads.
    const readFromMs = Date.now();
    const stacks = stacksOfDeploy(names, args.assembly);
    let allRead = true;
    for (const stackName of stacks) {
      for (const region of regions) {
        const resources = read("list-stack-resources", "StackResourceSummaries", stackName, region);
        if (resources) {
          const key = `${region} ${stackName}`;
          previous[key] = observe(previous[key], resources, Date.now(), thresholdMs);
          const { stalled } = previous[key];
          if (stalled.length > 0) stopDeploy(describeStall(stackName, region, stalled, minutes), deploy);
        }
        if (started) continue;
        const changeSets = read("list-change-sets", "Summaries", stackName, region);
        const events = read("describe-stack-events", "StackEvents", stackName, region, "--max-items", "1");
        if (!resources || !changeSets || !events) allRead = false;
        started = changedSince(startMs, { changeSets, events, resources });
      }
    }
    if (hasMadeNoChange({ startMs, nowMs: readFromMs, started, allRead, thresholdMs })) {
      stopDeploy([describeNoChange(stacks, minutes)], deploy);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
