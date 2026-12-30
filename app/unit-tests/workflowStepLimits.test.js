// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/workflowStepLimits.test.js

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { load } from "js-yaml";

const workflowDirectory = ".github/workflows";

const isCheckout = (step) => step?.uses?.startsWith("actions/checkout@") ?? false;
const isCdkDeploy = (step) => /\bcdk deploy\b/.test(step.run ?? "");
const hasLimit = (step) => typeof step["timeout-minutes"] === "number" && step["timeout-minutes"] > 0;
const isWatched = (step) => /scripts\/ci\/cdk-deploy-watched\.sh\b[\s\S]*\s-- [\s\S]*\bcdk deploy\b/.test(step.run);
const putsAnInputInShellText = (step) => /\$\{\{\s*(inputs|needs|github\.event)\b/.test(step.run);

// The step after a first try, when it is the same checkout and runs only after the first one failed.
function isSecondTryOf(first, step) {
  return (
    isCheckout(step) &&
    step.if === `steps.${first.id}.outcome == 'failure'` &&
    step.uses === first.uses &&
    isDeepStrictEqual(step.with, first.with) &&
    !step["continue-on-error"]
  );
}

function checkoutProblems(steps) {
  const problems = [];
  for (let index = 0; index < steps.length; index += 1) {
    const first = steps[index];
    if (!isCheckout(first)) continue;
    if (!hasLimit(first)) problems.push("a checkout has no limit");
    const second = steps[index + 1];
    if (!first.id || first["continue-on-error"] !== true || !isSecondTryOf(first, second)) {
      problems.push("a checkout has no second try");
      continue;
    }
    if (!hasLimit(second)) problems.push("the second try of a checkout has no limit");
    index += 1;
  }
  return problems;
}

function stepProblems(workflow) {
  return Object.entries(workflow.jobs ?? {}).flatMap(([job, { steps = [] }]) => {
    const deploys = steps.filter(isCdkDeploy);
    return [
      ...checkoutProblems(steps),
      ...deploys.filter((step) => !isWatched(step)).map(() => "a cdk deploy has no limit"),
      ...deploys.filter(putsAnInputInShellText).map(() => "a cdk deploy has an input in its shell text"),
    ].map((problem) => `${job}: ${problem}`);
  });
}

const workflows = readdirSync(workflowDirectory)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((file) => ({ file, workflow: load(readFileSync(`${workflowDirectory}/${file}`, "utf8")) }));

describe("workflow step limits", () => {
  it("are on every checkout, with a second try, and on every cdk deploy", () => {
    const steps = workflows.flatMap(({ workflow }) => Object.values(workflow.jobs ?? {}).flatMap((job) => job.steps ?? []));
    expect(steps.some(isCheckout)).toBe(true);
    expect(steps.some(isCdkDeploy)).toBe(true);
    expect(workflows.flatMap(({ file, workflow }) => stepProblems(workflow).map((problem) => `${file}::${problem}`))).toEqual([]);
  });

  const uses = "actions/checkout@0123456789abcdef";
  const first = { uses, "id": "checkout", "continue-on-error": true, "timeout-minutes": 3, "with": { "fetch-depth": 0 } };
  const second = { uses, "if": "steps.checkout.outcome == 'failure'", "timeout-minutes": 3, "with": { "fetch-depth": 0 } };
  const problemsOf = (...steps) => stepProblems({ jobs: { build: { steps } } });
  const without = (step, key) => Object.fromEntries(Object.entries(step).filter(([name]) => name !== key));

  it("accept a checkout and its second try", () => {
    expect(problemsOf(first, second, { run: "npm test" })).toEqual([]);
  });

  it("name the job of a checkout with no limit", () => {
    expect(problemsOf(without(first, "timeout-minutes"), second)).toEqual(["build: a checkout has no limit"]);
    expect(problemsOf(first, without(second, "timeout-minutes"))).toEqual(["build: the second try of a checkout has no limit"]);
  });

  it.each([
    ["no step follows", [first]],
    ["the first try fails the job", [without(first, "continue-on-error"), second]],
    ["the second try waits for another step", [first, { ...second, if: "steps.other.outcome == 'failure'" }]],
    ["the second try has another with", [first, { ...second, with: { "fetch-depth": 1 } }]],
    ["the second try has another version", [first, { ...second, uses: "actions/checkout@fedcba9876543210" }]],
    ["the second try hides its failure", [first, { ...second, "continue-on-error": true }]],
  ])("name the job of a checkout with no second try: %s", (_, steps) => {
    expect(problemsOf(...steps)).toContain("build: a checkout has no second try");
  });

  it("name the job of a cdk deploy that the watchdog does not watch", () => {
    const watched = '../scripts/ci/cdk-deploy-watched.sh --stacks a --regions eu-west-2 -- npx cdk deploy "$STACK_NAME"';
    expect(problemsOf({ run: "npx cdk deploy --all" })).toEqual(["build: a cdk deploy has no limit"]);
    expect(problemsOf({ run: watched })).toEqual([]);
  });

  it("name the job of a cdk deploy that takes an input as shell text", () => {
    const run = "../scripts/ci/cdk-deploy-watched.sh --stacks a --regions eu-west-2 -- npx cdk deploy ${{ inputs.stackName }}";
    expect(problemsOf({ run })).toEqual(["build: a cdk deploy has an input in its shell text"]);
  });
});
