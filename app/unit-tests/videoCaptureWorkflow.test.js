// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/videoCaptureWorkflow.test.js
//
// Runs the shell of video-capture.yml's first job as the runner does, with a curl and a gh that answer from the test.

import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load } from "js-yaml";

const workflow = load(fs.readFileSync(".github/workflows/video-capture.yml", "utf8"));
const HELD = "a".repeat(40);
const LATER = "b".repeat(40);
const SITE = "c".repeat(40);
const CHECKOUT = "d".repeat(40);

const stepNamed = (job, name) => workflow.jobs[job].steps.find((step) => step.name === name);

describe("video-capture.yml", () => {
  let bin;
  let output;

  beforeEach(() => {
    bin = fs.mkdtempSync(path.join(os.tmpdir(), "video-capture-"));
    output = path.join(bin, "output");
    fs.writeFileSync(output, "");
    const stub = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
    stub("curl", 'echo "curl $*" >> "$CALLS"; printf "%s" "$SITE_ANSWER"');
    stub("gh", 'echo "gh $*" >> "$CALLS"; case "$2" in *"/$HELD_COMMIT..."*) echo ahead ;; *) echo diverged ;; esac');
  });

  afterEach(() => fs.rmSync(bin, { recursive: true, force: true }));

  function run(name, env) {
    const result = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", stepNamed("params", name).run], {
      encoding: "utf8",
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        CALLS: path.join(bin, "calls"),
        GITHUB_OUTPUT: output,
        GITHUB_REF: "refs/heads/main",
        GITHUB_REPOSITORY: "owner/repo",
        GITHUB_SHA: CHECKOUT,
        HELD_COMMIT: HELD,
        SITE_ANSWER: SITE,
        ...env,
      },
    });
    const notice = /^::notice title=video-capture::(.*)$/m.exec(result.stdout);
    const calls = fs.existsSync(path.join(bin, "calls")) ? fs.readFileSync(path.join(bin, "calls"), "utf8") : "";
    return { status: result.status, stdout: result.stdout, notice: notice && JSON.parse(notice[1]), calls };
  }

  describe("the check of the commits", () => {
    const check = (env) => run("Stop when the site does not hold a commit that the recording needs", { SCRIPT: "tour", ...env });

    test("a site that holds every commit goes on", () => {
      const { status, notice, calls } = check({ CAPTURE_ENVIRONMENT_NAME: "prod", NEEDS: `${HELD} ${HELD}` });
      expect(status).toBe(0);
      expect(notice).toBeNull();
      expect(calls).toContain("https://submit.diyaccounting.co.uk/submit.version.txt");
      expect(calls.match(new RegExp(`compare/${HELD}\\.\\.\\.${SITE}`, "g"))).toHaveLength(2);
    });

    test("a site that lacks one commit stops the run and says which commit it serves", () => {
      const { status, notice, calls } = check({ CAPTURE_ENVIRONMENT_NAME: "ci", NEEDS: `${HELD} ${LATER}` });
      expect(status).toBe(1);
      expect(notice).toEqual({ script: "tour", environment: "ci", stopped: "site-without-commit", siteCommit: SITE });
      expect(calls).toContain("https://ci-submit.diyaccounting.co.uk/submit.version.txt");
    });

    test("a site whose version file names no commit stops the run", () => {
      const { status, notice } = check({ CAPTURE_ENVIRONMENT_NAME: "ci", NEEDS: HELD, SITE_ANSWER: "1.0.2" });
      expect(status).toBe(1);
      expect(notice).toEqual({ script: "tour", environment: "ci", stopped: "site-without-commit", siteCommit: null });
    });

    test.each([
      ["the simulator", "timer-check", "simulator"],
      ["a tool on the runner", "mcp-diya-gl", "prod"],
    ])("%s is checked by the commit of the checkout, and no site is asked", (_what, script, environment) => {
      const { status, calls } = check({ SCRIPT: script, CAPTURE_ENVIRONMENT_NAME: environment, NEEDS: HELD });
      expect(status).toBe(0);
      expect(calls).toContain(`compare/${HELD}...${CHECKOUT}`);
      expect(calls).not.toContain("curl");
    });

    test("runs only when commits are named", () => {
      expect(stepNamed("params", "Stop when the site does not hold a commit that the recording needs").if).toBe(
        "${{ inputs.needs != '' }}",
      );
    });
  });

  describe("the inputs", () => {
    const normalise = (env) =>
      run("Normalise params", {
        REQUESTED_SCRIPT: "timer-check",
        REQUESTED_ENVIRONMENT: "(auto)",
        DEPLOYMENT_NAME: "",
        SKIP_NATIVE_AUTH_DISABLE: "false",
        NEEDS: "",
        REQUEST: "",
        ...env,
      });

    test("a run with no commits and no request is taken as it is", () => {
      expect(normalise({}).status).toBe(0);
      const written = fs.readFileSync(output, "utf8");
      expect(written).toContain("script=timer-check\n");
      expect(written).toContain("environment-name=simulator\n");
      expect(written).toContain("github-environment=ci\n");
    });

    test("a request and its commits are taken", () => {
      expect(normalise({ NEEDS: `${HELD} ${LATER}`, REQUEST: "20260501T101500Z-0a1b" }).status).toBe(0);
    });

    test.each([
      ["a short commit", { NEEDS: "abc1234" }],
      ["two spaces between commits", { NEEDS: `${HELD}  ${LATER}` }],
      ["a command among the commits", { NEEDS: `${HELD} $(id)` }],
      ["a request of another shape", { REQUEST: "today" }],
      ["a request with a second line", { REQUEST: "20260501T101500Z-0a1b\nscript=tour" }],
      ["a script with a path", { REQUESTED_SCRIPT: "../package" }],
      ["a deployment name with a second line", { DEPLOYMENT_NAME: "ci-a\nscript=tour" }],
    ])("%s is refused before anything is written", (_what, env) => {
      expect(normalise(env).status).toBe(1);
      expect(fs.readFileSync(output, "utf8")).toBe("");
    });

    test("no input reaches a shell inside the text of its script", () => {
      const scripts = Object.values(workflow.jobs).flatMap((job) => job.steps.map((step) => step.run ?? ""));
      expect(scripts.filter((script) => /\$\{\{ (inputs|needs\.params\.outputs\.(script|deployment-name))/.test(script))).toEqual([]);
    });

    test("the run's name ends with the request", () => {
      expect(workflow["run-name"]).toBe("record ${{ inputs.script }} video${{ inputs.request && format(' [{0}]', inputs.request) || '' }}");
    });
  });

  test("the first job can only read the repository", () => {
    expect(workflow.jobs.params.permissions).toEqual({ contents: "read" });
  });

  test.each(["capture", "capture-docker"])("%s cuts the sheets after the timing check, and a failed cut fails the job", (job) => {
    const names = workflow.jobs[job].steps.map((step) => step.name);
    expect(names.indexOf("Cut the review sheets")).toBe(names.indexOf("Check video timings") + 1);
    expect(stepNamed(job, "Cut the review sheets")["continue-on-error"]).toBeUndefined();
    expect(stepNamed(job, "Upload the review sheets").with.name).toBe("video-review-${{ needs.params.outputs.script }}");
  });
});
