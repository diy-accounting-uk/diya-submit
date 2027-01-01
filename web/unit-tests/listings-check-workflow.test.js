// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/listings-check-workflow.test.js

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "js-yaml";
import { expect, test } from "vitest";
import { findSiblings } from "../../scripts/build-marketing-site.mjs";

const { steps } = load(readFileSync(".github/workflows/listings-check.yml", "utf8")).jobs["check-marketing-site"];

test("the sites that the workflow checks out end beside the repository, where the marketing build looks for them", () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), "listings-check-")));
  try {
    const workspace = join(parent, "repository");
    const checkouts = new Set(steps.map((step) => step.with?.path).filter(Boolean));
    expect(checkouts.size).toBe(2);
    for (const folder of checkouts) mkdirSync(join(workspace, folder), { recursive: true });
    const { run } = steps.find((step) => step.name === "Move the sites beside this repository");
    execFileSync("bash", ["-e", "-c", run], { cwd: workspace, env: { PATH: process.env.PATH, GITHUB_WORKSPACE: workspace } });
    expect(findSiblings(parent)).toBe(parent);
  } finally {
    rmSync(parent, { recursive: true });
  }
});
