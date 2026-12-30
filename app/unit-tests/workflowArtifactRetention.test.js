// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/workflowArtifactRetention.test.js -- an artifact with no limit of its own stays for the repository's
// default time, so each upload names its days.

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { load } from "js-yaml";

const LONGEST_DAYS = 90;

function hasDays(step) {
  const days = step.with?.["retention-days"];
  return Number.isInteger(days) && days >= 1 && days <= LONGEST_DAYS;
}

// A workflow holds its steps in its jobs, and a composite action under runs.
function stepsOf(file) {
  return [...Object.values(file.jobs ?? {}).flatMap((job) => job.steps ?? []), ...(file.runs?.steps ?? [])];
}

const uploadsOf = (file) => stepsOf(file).filter((step) => step.uses?.startsWith("actions/upload-artifact@"));
const uploadsWithoutDays = (file) =>
  uploadsOf(file)
    .filter((step) => !hasDays(step))
    .map((step) => step.with?.name);

const files = [".github/workflows", ".github/actions"].flatMap((directory) =>
  readdirSync(directory, { recursive: true })
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => join(directory, name)),
);
const read = (path) => load(readFileSync(path, "utf8"));

describe("the days that GitHub keeps an artifact", () => {
  it("are set on every upload", () => {
    expect(files.flatMap((path) => uploadsOf(read(path))).length).toBeGreaterThan(0);
    expect(files.flatMap((path) => uploadsWithoutDays(read(path)).map((name) => `${path}::${name}`))).toEqual([]);
  });

  it("are missing from an upload with none, and with a value that GitHub does not take", () => {
    const upload = (name, days) => ({
      uses: "actions/upload-artifact@0123",
      with: { name, ...(days === undefined ? {} : { "retention-days": days }) },
    });
    const steps = [upload("none"), upload("zero", 0), upload("long", 91), upload("word", "week"), upload("three", 3)];
    expect(uploadsWithoutDays({ jobs: { build: { steps } } })).toEqual(["none", "zero", "long", "word"]);
    expect(uploadsWithoutDays({ runs: { using: "composite", steps } })).toEqual(["none", "zero", "long", "word"]);
  });

  it("are not asked of a step that uploads nothing", () => {
    expect(uploadsWithoutDays({ jobs: { build: { steps: [{ run: "true" }, { uses: "actions/download-artifact@0123" }] } } })).toEqual([]);
    expect(uploadsWithoutDays({ jobs: { call: { uses: "./.github/workflows/test.yml" } } })).toEqual([]);
  });
});
