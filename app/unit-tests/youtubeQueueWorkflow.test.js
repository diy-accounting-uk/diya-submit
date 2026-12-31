// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/youtubeQueueWorkflow.test.js

import { describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "js-yaml";

const workflow = load(readFileSync(".github/workflows/youtube-queue.yml", "utf8"));
const { budget, youtube, record } = workflow.jobs;
const stepOf = (job, name) => job.steps.find((step) => step.name === name);

function runStep(step, env) {
  return spawnSync("bash", ["-e", "-c", step.run], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
}

function noticeOf(output) {
  const line = output.split("\n").find((each) => each.startsWith("::notice title=youtube-queue::"));
  return JSON.parse(line.slice("::notice title=youtube-queue::".length).replaceAll("%25", "%"));
}

describe("youtube-queue.yml", () => {
  test("starts by dispatch alone, one run at a time, and stops none", () => {
    expect(Object.keys(workflow.on)).toEqual(["workflow_dispatch"]);
    expect(workflow.concurrency).toEqual({ "group": "youtube-queue", "cancel-in-progress": false });
    expect(Object.keys(workflow.on.workflow_dispatch.inputs)).toEqual(["step", "items", "queue-units", "queue-uploads", "used", "request"]);
    expect(workflow["run-name"]).toContain("format(' [{0}]', inputs.request)");
  });

  test("refuses a branch, and a request that is not an id, in its first job, which the others wait for", () => {
    const step = budget.steps[0];
    expect(runStep(step, { GITHUB_REF: "refs/heads/main", REQUEST: "" }).status).toBe(0);
    expect(runStep(step, { GITHUB_REF: "refs/heads/main", REQUEST: "20270105T150000Z-0a1b" }).status).toBe(0);
    expect(runStep(step, { GITHUB_REF: "refs/heads/claude/x", REQUEST: "" }).status).toBe(1);
    expect(runStep(step, { GITHUB_REF: "refs/heads/main", REQUEST: "x$(id)" }).status).toBe(1);
    expect(youtube.needs).toBe("budget");
    expect(youtube.if).not.toMatch(/always|failure|cancelled/);
    expect(record.needs).toEqual(["budget", "youtube"]);
  });

  test("gives each job its own sign-in and no other", () => {
    const text = (job) => JSON.stringify(job);
    expect(text(budget)).not.toMatch(/configure-aws-credentials|create-github-app-token/);
    expect(text(youtube)).not.toMatch(/google-github-actions|create-github-app-token/);
    expect(text(record)).not.toMatch(/google-github-actions|configure-aws-credentials/);
    expect(record.permissions["id-token"]).toBeUndefined();
    for (const job of [budget, youtube, record]) expect(job.environment).toBeUndefined();
  });

  test("puts no expression in a command, so an input reaches a shell through the environment", () => {
    const commands = [budget, youtube, record].flatMap((job) => job.steps.map((step) => step.run ?? ""));
    expect(commands.filter((command) => command.includes("${{"))).toEqual([]);
  });

  test("makes the App's token after the files are built", () => {
    const names = record.steps.map((step) => step.name);
    expect(names.indexOf("Generate a token for diya-agent")).toBeGreaterThan(names.indexOf("Put the videos into the lists and the pages"));
  });
});

describe("the notice", () => {
  const withFile = (use) => {
    const directory = mkdtempSync(join(tmpdir(), "youtube-queue-notice-"));
    try {
      return use(join(directory, "state.json"));
    } finally {
      rmSync(directory, { recursive: true });
    }
  };

  test("of the job youtube is its state, and the items as they came when it has none", () => {
    const step = stepOf(youtube, "Write the notice");
    expect(step.if).toBe("${{ always() }}");
    const state = { step: "upload", used: 1, items: [], stopped: "reserve" };
    withFile((file) => {
      writeFileSync(file, JSON.stringify(state));
      expect(noticeOf(runStep(step, { STATE_FILE: file, STEP: "upload", ITEMS: "[]", USED: "0" }).stdout)).toEqual(state);
    });
    const ITEMS = '[{"script":"tour","run":1,"videoId":null,"replaces":null,"left":null}]';
    withFile((file) =>
      expect(noticeOf(runStep(step, { STATE_FILE: file, STEP: "upload", ITEMS, USED: "700" }).stdout)).toEqual({
        step: "upload",
        used: 700,
        items: [{ script: "tour", videoId: null, replaces: null, left: null, units: 0, error: "not-started" }],
        stopped: null,
      }),
    );
    withFile((file) => {
      const { status, stdout } = runStep(step, { STATE_FILE: file, STEP: "upload", ITEMS: "no json", USED: "" });
      expect(status).toBe(0);
      expect(noticeOf(stdout).items).toEqual([]);
    });
  });

  test("of the job record names the commit, and no video when the commit failed", () => {
    const step = stepOf(record, "Write the notice");
    const state = { branch: "claude/videos-2027-01-05", commit: null, scripts: ["tour"] };
    const notice = (env) =>
      withFile((file) => {
        writeFileSync(file, JSON.stringify(state));
        return noticeOf(runStep(step, { STATE_FILE: file, ...env }).stdout);
      });
    expect(notice({ COMMIT: "abc", COMMIT_OUTCOME: "success" })).toEqual({ ...state, commit: "abc" });
    expect(notice({ COMMIT: "", COMMIT_OUTCOME: "skipped" })).toEqual(state);
    expect(notice({ COMMIT: "", COMMIT_OUTCOME: "failure" })).toEqual({ ...state, scripts: [] });
  });
});
