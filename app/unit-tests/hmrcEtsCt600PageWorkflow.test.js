// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { afterAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "js-yaml";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflow = load(readFileSync(resolve(ROOT, ".github/workflows/hmrc-ets-ct600-page.yml"), "utf8"));
const journeys = readFileSync(resolve(ROOT, "behaviour-tests/companyTaxReturn.behaviour.test.js"), "utf8");
const titles = [...journeys.matchAll(/^test\("([^"]+ @ets-[a-z-]+)"/gm)].map(([, title]) => title);

const { options } = workflow.on.workflow_dispatch.inputs.journey;
const step = workflow.jobs["file-through-the-page"].steps.find(({ id }) => id === "behaviour-test");

// A stand-in for npx on the PATH records what the step hands it.
const bin = mkdtempSync(join(tmpdir(), "ets-page-"));
writeFileSync(join(bin, "npx"), '#!/usr/bin/env bash\nprintf "%s\\n" "$@"\n');
chmodSync(join(bin, "npx"), 0o755);
afterAll(() => rmSync(bin, { recursive: true }));

function titlesOf(journey) {
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, JOURNEY: journey, SUITE: workflow.env.SUITE };
  const { status, stdout } = spawnSync("bash", ["-e", "-c", step.run], { env, encoding: "utf8" });
  expect(status).toBe(0);
  const handed = stdout.trimEnd().split("\n");
  expect(handed).toContain("--project=companyTaxReturnBehaviour");
  const pattern = new RegExp(handed[handed.indexOf("--grep") + 1]);
  return titles.filter((title) => pattern.test(title));
}

describe("hmrc-ets-ct600-page.yml", () => {
  it.each(options.filter((option) => option !== "all"))("the choice %s files its one journey", (journey) => {
    expect(titlesOf(journey)).toEqual([expect.stringMatching(new RegExp(`@ets-${journey}$`))]);
  });

  it("the choice all files every journey, and each journey is a choice", () => {
    expect(titlesOf("all")).toEqual(titles);
    expect(titles.map((title) => title.split("@ets-")[1]).sort()).toEqual(options.filter((option) => option !== "all").sort());
  });
});
