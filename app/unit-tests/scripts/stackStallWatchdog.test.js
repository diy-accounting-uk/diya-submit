// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/stackStallWatchdog.test.js

import { describe, test, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  changedSince,
  describeNoChange,
  describeStall,
  hasMadeNoChange,
  observe,
  STALL_THRESHOLD_MS,
  unidentifiedInProgress,
} from "../../../scripts/ci/stack-stall-watchdog.mjs";
import { withDependencies } from "../../../scripts/ci/deploy-stacks.mjs";

const recorded = JSON.parse(readFileSync(new URL("./fixtures/stack-stalled-alarm.json", import.meta.url), "utf8")).StackResourceSummaries;

const MINUTE = 60 * 1000;

describe("stack stall watchdog decision", () => {
  test("the recorded stuck AccountStack has one unidentified resource in progress", () => {
    const found = unidentifiedInProgress(recorded);
    expect(found.map((r) => r.LogicalResourceId)).toEqual(["QueueDlqAlarmaccountE9659E8F"]);
    expect(found[0].ResourceType).toBe("AWS::CloudWatch::Alarm");
  });

  test("the recorded stack is reported stalled after 15 minutes of an unchanged state", () => {
    let seen = observe(undefined, recorded, 0);
    for (let minute = 1; minute < 15; minute++) {
      seen = observe(seen, recorded, minute * MINUTE);
      expect(seen.stalled).toEqual([]);
    }
    seen = observe(seen, recorded, 15 * MINUTE);
    expect(seen.stalled.map((r) => r.LogicalResourceId)).toEqual(["QueueDlqAlarmaccountE9659E8F"]);
    expect(describeStall("prod-x-app-AccountStack", "eu-west-2", seen.stalled, 15)[0]).toContain(
      "QueueDlqAlarmaccountE9659E8F (AWS::CloudWatch::Alarm)",
    );
  });

  test("another resource changing state restarts the clock", () => {
    let seen = observe(undefined, recorded, 0);
    seen = observe(seen, recorded, 14 * MINUTE);
    const changed = recorded.map((r, i) => (i === 0 ? { ...r, ResourceStatus: "UPDATE_COMPLETE" } : r));
    seen = observe(seen, changed, 15 * MINUTE);
    expect(seen.stalled).toEqual([]);
    seen = observe(seen, changed, 15 * MINUTE + STALL_THRESHOLD_MS - MINUTE);
    expect(seen.stalled).toEqual([]);
  });

  test("an in-progress resource with a physical id is never a stall", () => {
    const withId = recorded.map((r) => (r.ResourceStatus === "CREATE_IN_PROGRESS" ? { ...r, PhysicalResourceId: "arn:x" } : r));
    let seen = observe(undefined, withId, 0);
    seen = observe(seen, withId, 60 * MINUTE);
    expect(seen.stalled).toEqual([]);
  });

  test("a stack with every resource complete is never a stall", () => {
    const done = recorded.map((r) => ({ ...r, ResourceStatus: "CREATE_COMPLETE", PhysicalResourceId: "x" }));
    let seen = observe(undefined, done, 0);
    seen = observe(seen, done, 60 * MINUTE);
    expect(seen.stalled).toEqual([]);
  });
});

describe("a deploy that has changed nothing", () => {
  const startMs = Date.parse("2026-01-01T12:00:00Z");
  const before = "2026-01-01T11:59:59Z";
  const after = "2026-01-01T12:00:01Z";
  const waiting = { startMs, nowMs: startMs + STALL_THRESHOLD_MS, started: false, allRead: true };

  test("has started once a stack has a new change set, a new event or a changed resource", () => {
    expect(changedSince(startMs, {})).toBe(false);
    const old = { changeSets: [{ CreationTime: before }], events: [{ Timestamp: before }], resources: [{ LastUpdatedTimestamp: before }] };
    expect(changedSince(startMs, old)).toBe(false);
    expect(changedSince(startMs, { ...old, changeSets: [{ CreationTime: after }] })).toBe(true);
    expect(changedSince(startMs, { ...old, events: [{ Timestamp: after }] })).toBe(true);
    expect(changedSince(startMs, { ...old, resources: [{ LastUpdatedTimestamp: after }] })).toBe(true);
  });

  test("is stalled 15 minutes after its start, and not before", () => {
    expect(hasMadeNoChange({ ...waiting, nowMs: waiting.nowMs - 1 })).toBe(false);
    expect(hasMadeNoChange(waiting)).toBe(true);
    expect(describeNoChange(["a", "b"], 15)).toContain("(a, b)");
  });

  test("is never stalled by this rule once a stack has started to change, or while a read fails", () => {
    expect(hasMadeNoChange({ ...waiting, nowMs: startMs + 60 * MINUTE, started: true })).toBe(false);
    expect(hasMadeNoChange({ ...waiting, nowMs: startMs + 60 * MINUTE, allRead: false })).toBe(false);
  });
});

describe("the stacks of a deploy", () => {
  const stack = (dependencies = [], stackName) => ({ type: "aws:cloudformation:stack", dependencies, properties: { stackName } });
  const manifest = {
    artifacts: {
      "Tree": { type: "cdk:tree" },
      "api": stack(["api.assets", "auth", "data-id"]),
      "api.assets": { type: "cdk:asset-manifest" },
      "auth": stack(["data-id"]),
      "data-id": stack([], "data"),
      "edge": stack(["api"]),
    },
  };

  test("are the named ones and every stack that they depend on, by stack name", () => {
    expect(withDependencies(["api"], manifest)).toEqual(["api", "auth", "data"]);
    expect(withDependencies(["data"], manifest)).toEqual(["data"]);
  });

  test("keep a name that the assembly does not hold", () => {
    expect(withDependencies(["other"], manifest)).toEqual(["other"]);
  });
});
