// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/youtubeQueueWorkflow.test.js

import { describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "js-yaml";

const workflow = load(readFileSync(".github/workflows/youtube-queue.yml", "utf8"));
const { budget, youtube, record } = workflow.jobs;
const stepOf = (job, name) => job.steps.find((step) => step.name === name);

function runStep(step, env, cwd) {
  return spawnSync("bash", ["-e", "-c", step.run], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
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

  test("refuses a re-run of the job youtube before it signs in, and says what to do", () => {
    const [step] = youtube.steps;
    expect(runStep(step, { GITHUB_RUN_ATTEMPT: "1" }).status).toBe(0);
    const again = runStep(step, { GITHUB_RUN_ATTEMPT: "2" });
    expect(again.status).toBe(1);
    expect(again.stdout).toMatch(/::error::.*Start the workflow again/);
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

describe("the commit to the day's branch", () => {
  const step = stepOf(record, "Commit to the day's branch");
  const commitWith = (script) => {
    const directory = mkdtempSync(join(tmpdir(), "youtube-queue-commit-"));
    try {
      mkdirSync(join(directory, "scripts"));
      writeFileSync(join(directory, "scripts/github-api-commit.sh"), `#!/usr/bin/env bash\n${script}\n`, { mode: 0o755 });
      const output = join(directory, "output");
      writeFileSync(output, "");
      const env = {
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: directory,
        GITHUB_REPOSITORY: "o/r",
        BRANCH: "b",
        BASE_SHA: "c",
        MESSAGE_FILE: "m",
      };
      const { status } = runStep(step, env, directory);
      return { status, output: readFileSync(output, "utf8") };
    } finally {
      rmSync(directory, { recursive: true });
    }
  };

  test("gives the lines of its result alone to the next steps", () => {
    const lines = "echo 'HEAD is now at 0123456 The site shows'; echo commit-oid=abc; echo commit-url=https://u";
    expect(commitWith(lines)).toEqual({ status: 0, output: "commit-oid=abc\ncommit-url=https://u\n" });
  });

  test("fails when the script fails", () => {
    expect(commitWith("exit 1")).toEqual({ status: 1, output: "" });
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
    expect(step.if).toBe("${{ always() && github.run_attempt == '1' }}");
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

  test("of the job record names the commit, and no video when the commit was not made", () => {
    const step = stepOf(record, "Write the notice");
    const state = { branch: "claude/videos-2027-01-05", commit: null, scripts: ["tour"] };
    const notice = (env) =>
      withFile((file) => {
        writeFileSync(file, JSON.stringify(state));
        return noticeOf(runStep(step, { STATE_FILE: file, ...env }).stdout);
      });
    expect(notice({ COMMIT: "abc", COMMIT_OUTCOME: "success", HAS_COMMIT: "true" })).toEqual({ ...state, commit: "abc" });
    expect(notice({ COMMIT: "", COMMIT_OUTCOME: "failure", HAS_COMMIT: "true" })).toEqual({ ...state, scripts: [] });
    // The step before it, which makes the App's token, failed.
    expect(notice({ COMMIT: "", COMMIT_OUTCOME: "skipped", HAS_COMMIT: "true" })).toEqual({ ...state, scripts: [] });
    // The branch holds the videos already.
    expect(notice({ COMMIT: "", COMMIT_OUTCOME: "skipped", HAS_COMMIT: "false" })).toEqual(state);
  });
});
