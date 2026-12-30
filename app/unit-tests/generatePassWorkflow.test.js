// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/generatePassWorkflow.test.js
//
// generate-pass.yml has two outputs. A private run writes its codes to a bucket and shows the pass
// type and the count. Only a run for ci may be other than private.

import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { load } from "js-yaml";

const workflow = load(readFileSync(".github/workflows/generate-pass.yml", "utf8"));
const PRIVATE_FLAG = "needs.params.outputs.private-output";
const TO_NOWHERE = /> \/dev\/null\s*$/;

const runsOnlyWhenPublic = (step) => new RegExp(`^\\$\\{\\{ ${PRIVATE_FLAG} == 'false'( &&[^|]*)? \\}\\}$`).test(step.if ?? "");
const commandsOf = (step) => (step.run ?? "").replaceAll("\\\n", " ").split("\n");

function commandProblems(command) {
  const problems = [];
  if (/generate-pass\.js/.test(command) && !/ --to "\$\{PRIVATE_FOLDER\}"/.test(command)) problems.push("makes passes with no bucket");
  if (/create-hmrc-test-user\.js|ensure-cognito-test-user\.js/.test(command)) {
    if (!TO_NOWHERE.test(command)) problems.push("prints a test user");
    if (!/^\s*GITHUB_OUTPUT=/.test(command)) problems.push("puts a test user in the step outputs");
  }
  const namesAFile = /passes-output\.json|qr-codes\/|hmrc-test-user\.json|SIGN_IN_FILE\}/.test(command);
  const copiesToOrFromBucket = /^\s*aws s3 cp --only-show-errors \S+ "\$\{PRIVATE_FOLDER\}\/|^\s*echo "read-command=/.test(command);
  const writesTheFile = /^\s*GITHUB_OUTPUT=/.test(command);
  if (namesAFile && !copiesToOrFromBucket && !writesTheFile) problems.push("reads a file that holds a code");
  return problems;
}

/** What a private run of these steps can show. */
function privateRunProblems(steps) {
  return steps
    .filter((step) => !runsOnlyWhenPublic(step))
    .flatMap((step) => {
      const problems = commandsOf(step).flatMap(commandProblems);
      if (step.uses?.startsWith("actions/upload-artifact@")) problems.push("uploads an artifact");
      const text = JSON.stringify(step);
      if (/steps\.(hmrc-user|cognito-user|generate)\.outputs/.test(text)) problems.push("reads the outputs of a public step");
      if (/\$\{\{[^}]*(inputs|outputs)\.notes\b/.test(text)) problems.push("shows the notes");
      return problems.map((problem) => `${step.name}: ${problem}`);
    });
}

function normalisedParams(inputs) {
  const { run } = workflow.jobs.params.steps.find(({ id }) => id === "normalise");
  const script = run.replace(/\$\{\{ inputs\.([\w-]+) \}\}/g, (_, name) => String(inputs[name] ?? ""));
  const folder = mkdtempSync(path.join(tmpdir(), "generate-pass-"));
  try {
    const output = path.join(folder, "output");
    execFileSync("bash", ["-e", "-c", script], { env: { ...process.env, GITHUB_OUTPUT: output }, stdio: "pipe" });
    const lines = readFileSync(output, "utf8").trim().split("\n");
    return Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));
  } finally {
    rmSync(folder, { recursive: true });
  }
}

describe("the pass workflow", () => {
  it.each([
    ["a prod dispatch", { environment: "prod" }, "true"],
    ["a prod dispatch that turns it off", { "environment": "prod", "private-output": false }, "true"],
    ["a prod deploy", { "environment-name": "prod" }, "true"],
    ["an environment with another name", { environment: "production" }, "true"],
    ["a ci dispatch that turns it on", { "environment": "ci", "private-output": true }, "true"],
    ["a ci dispatch", { "environment": "ci", "private-output": false }, "false"],
    ["a ci deploy", { "environment-name": "ci" }, "false"],
    ["the schedule and a push", {}, "false"],
  ])("for %s sets private-output", (_, inputs, expected) => {
    expect(normalisedParams(inputs)["private-output"]).toBe(expected);
  });

  it("hands the flag to the job that makes the passes", () => {
    expect(workflow.jobs.params.outputs["private-output"]).toBe("${{ steps.normalise.outputs.private-output }}");
  });

  it("shows no code, test user or notes in a private run", () => {
    expect(Object.values(workflow.jobs).flatMap(({ steps }) => privateRunProblems(steps))).toEqual([]);
  });

  it("makes the passes once in each kind of run", () => {
    const makers = workflow.jobs.generate.steps.filter((step) => commandsOf(step).some((command) => /generate-pass\.js/.test(command)));
    expect(makers.map((step) => step.if)).toEqual([`\${{ ${PRIVATE_FLAG} != 'false' }}`, `\${{ ${PRIVATE_FLAG} == 'false' }}`]);
  });

  it.each([
    ["an upload", { uses: "actions/upload-artifact@0123456789abcdef", with: { path: "passes-output.json" } }, "uploads an artifact"],
    ["passes with no bucket", { run: 'node scripts/generate-pass.js "${PASS_TYPE}" prod --qr' }, "makes passes with no bucket"],
    ["a summary of the codes", { run: "cat passes-output.json >> $GITHUB_STEP_SUMMARY" }, "reads a file that holds a code"],
    ["a copy to stdout", { run: 'aws s3 cp "${PRIVATE_FOLDER}/passes-output.json" -' }, "reads a file that holds a code"],
    ["the notes", { run: 'echo "${{ inputs.notes }}"' }, "shows the notes"],
    ["a test user on stdout", { run: "GITHUB_OUTPUT=/dev/null node scripts/create-hmrc-test-user.js" }, "prints a test user"],
    [
      "a test user in the outputs",
      { run: "node scripts/ensure-cognito-test-user.js prod passGeneration > /dev/null" },
      "puts a test user in the step outputs",
    ],
    [
      "a test user in the summary",
      { run: 'echo "${{ steps.cognito-user.outputs.test-auth-password }}" >> $GITHUB_STEP_SUMMARY' },
      "reads the outputs of a public step",
    ],
  ])("is refused in a private run with %s", (_, step, problem) => {
    const named = { name: "Step", ...step };
    expect(privateRunProblems([named])).toEqual([`Step: ${problem}`]);
    expect(privateRunProblems([{ ...named, if: `\${{ ${PRIVATE_FLAG} != 'false' }}` }])).toEqual([`Step: ${problem}`]);
    expect(privateRunProblems([{ ...named, if: `\${{ ${PRIVATE_FLAG} == 'false' }}` }])).toEqual([]);
  });

  it("writes the passes where the bucket's lifecycle rule deletes them", () => {
    const { run } = workflow.jobs.generate.steps.find(({ id }) => id === "private-folder");
    expect(run).toContain('FOLDER="generated-passes/${GITHUB_RUN_ID}"');
    expect(readFileSync("infra/main/java/co/uk/diyaccounting/submit/stacks/BackupStack.java", "utf8")).toContain(
      '.prefix("generated-passes/")',
    );
  });
});
