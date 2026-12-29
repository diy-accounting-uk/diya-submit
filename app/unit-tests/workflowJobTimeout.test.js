// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/workflowJobTimeout.test.js

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { load } from "js-yaml";

const workflowDirectory = ".github/workflows";

function hasLimit(job) {
  const limit = job["timeout-minutes"];
  return typeof limit === "number" && limit > 0;
}

// GitHub refuses timeout-minutes on a job that calls a workflow, so the called workflow's jobs carry it.
function jobsWithoutLimit(workflow) {
  return Object.entries(workflow.jobs ?? {})
    .filter(([, job]) => job.steps && !hasLimit(job))
    .map(([name]) => name);
}

function findJobsWithoutLimit() {
  return readdirSync(workflowDirectory)
    .filter((name) => /\.ya?ml$/.test(name))
    .flatMap((file) => jobsWithoutLimit(load(readFileSync(`${workflowDirectory}/${file}`, "utf8"))).map((job) => `${file}::${job}`));
}

describe("workflow job time limits", () => {
  it("are set on every job that has steps", () => {
    expect(findJobsWithoutLimit()).toEqual([]);
  });

  it("are missing from a job whose steps alone have one", () => {
    const steps = [{ "run": "node a.js", "timeout-minutes": 5 }];
    expect(jobsWithoutLimit({ jobs: { build: { steps } } })).toEqual(["build"]);
    expect(jobsWithoutLimit({ jobs: { build: { steps, "timeout-minutes": 0 } } })).toEqual(["build"]);
    expect(jobsWithoutLimit({ jobs: { build: { steps, "timeout-minutes": 10 } } })).toEqual([]);
  });

  it("are not asked of a job that calls another workflow", () => {
    expect(jobsWithoutLimit({ jobs: { test: { uses: "./.github/workflows/test.yml" } } })).toEqual([]);
  });
});
