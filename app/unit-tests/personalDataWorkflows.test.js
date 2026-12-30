// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/personalDataWorkflows.test.js
//
// The run page, the log and the artifacts of a workflow are public. So a workflow takes the id of a
// request (scripts/data-subject.js) in place of a person's address or sub, and writes the export of
// a person's data to a private bucket.

import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { load } from "js-yaml";

const workflowDirectory = ".github/workflows";
const EXPORT_PREFIX = "user-data-exports/";

const namesAPerson = (name, { description = "" }) =>
  name
    .toLowerCase()
    .split(/[-_]/)
    .some((word) => ["email", "mail", "sub", "address"].includes(word)) ||
  /\b(e-?mail address|user('s)? (hashed )?sub|hashed sub)\b/i.test(description);
const isUpload = (step) => step.uses?.startsWith("actions/upload-artifact@") ?? false;
const commandsOf = (step) => (step.run ?? "").replaceAll("\\\n", " ").split("\n");
const exportsData = (command) => /export-user-data\.js/.test(command) && !/--dry-run/.test(command);

function inputProblems(workflow) {
  return ["workflow_dispatch", "workflow_call"].flatMap((event) =>
    Object.entries(workflow.on?.[event]?.inputs ?? {})
      .filter(([name, input]) => namesAPerson(name, input ?? {}))
      .map(([name]) => `the ${event} input ${name} names a person`),
  );
}

function exportProblems(job, steps) {
  const commands = steps.flatMap(commandsOf).filter(exportsData);
  const problems = commands.filter((command) => !/ --to /.test(command)).map(() => `${job}: an export has no bucket`);
  const holdsExport = (step) => commands.length > 0 || /user-data-export/.test(`${step.with?.name} ${step.with?.path}`);
  return [...problems, ...steps.filter((step) => isUpload(step) && holdsExport(step)).map(() => `${job}: an artifact holds an export`)];
}

const problemsOf = (workflow) => [
  ...inputProblems(workflow),
  ...Object.entries(workflow.jobs ?? {}).flatMap(([job, { steps = [] }]) => exportProblems(job, steps)),
];

const workflows = readdirSync(workflowDirectory)
  .filter((name) => /\.ya?ml$/.test(name))
  .map((file) => ({ file, workflow: load(readFileSync(`${workflowDirectory}/${file}`, "utf8")) }));
const workflowNamed = (name) => workflows.find(({ file }) => file === name).workflow;

describe("workflows that act for one person", () => {
  it("take no address and no sub as an input, and upload no export", () => {
    expect(workflows.flatMap(({ file, workflow }) => problemsOf(workflow).map((problem) => `${file}: ${problem}`))).toEqual([]);
  });

  it.each([
    ["an address", { email: { type: "string" } }],
    ["an address under another name", { "user-address": { type: "string" } }],
    ["a hashed sub", { "hashed-sub": { type: "string" } }],
    ["an address that only the description names", { who: { description: "User email address" } }],
  ])("are named when an input takes %s", (_, inputs) => {
    const [name] = Object.keys(inputs);
    expect(problemsOf({ on: { workflow_dispatch: { inputs } } })).toEqual([`the workflow_dispatch input ${name} names a person`]);
    expect(problemsOf({ on: { workflow_call: { inputs } } })).toEqual([`the workflow_call input ${name} names a person`]);
  });

  it("are named when a job uploads an export or writes it to no bucket", () => {
    const upload = (path) => ({ uses: "actions/upload-artifact@0123456789abcdef", with: { name: "data", path } });
    const problemsOfSteps = (...steps) => problemsOf({ jobs: { data: { steps } } });
    const toBucket = { run: 'node scripts/export-user-data.js ci \\\n  --hashed-sub "$H" --to "$URI"' };

    expect(problemsOfSteps(toBucket)).toEqual([]);
    expect(problemsOfSteps({ run: "node scripts/export-user-data.js ci --hashed-sub $H --dry-run" })).toEqual([]);
    expect(problemsOfSteps({ run: "node scripts/export-user-data.js ci --hashed-sub $H" })).toEqual(["data: an export has no bucket"]);
    expect(problemsOfSteps(upload("user-data-export-*.json"))).toEqual(["data: an artifact holds an export"]);
    expect(problemsOfSteps(toBucket, upload("*.json"))).toEqual(["data: an artifact holds an export"]);
    expect(problemsOfSteps(upload("coverage/"))).toEqual([]);
  });

  it("delete the request at the end, also after a failure", () => {
    const forgets = (step) => /data-subject\.js forget/.test(step.run ?? "");
    for (const [file, job] of [
      ["export-user-data.yml", "export-by-email"],
      ["delete-user-data.yml", "delete-data"],
      ["generate-pass.yml", "generate"],
    ]) {
      const last = workflowNamed(file).jobs[job].steps.at(-1);
      expect(forgets(last), file).toBe(true);
      expect(last.if, file).toMatch(/always\(\)/);
    }
    const { "forget-request": forget, ...others } = workflowNamed("delete-user-data-by-email.yml").jobs;
    expect(forget.if).toBe("always()");
    expect(forget.needs.toSorted()).toEqual(Object.keys(others).toSorted());
    expect(forget.steps.some(forgets)).toBe(true);
  });

  it("write each export where the bucket's lifecycle rule deletes it", () => {
    for (const file of ["export-user-data.yml", "delete-user-data-by-email.yml"]) {
      expect(readFileSync(`${workflowDirectory}/${file}`, "utf8"), file).toContain(`s3://\${BUCKET}/${EXPORT_PREFIX}\${REQUEST_ID}.json`);
    }
    expect(readFileSync("infra/main/java/co/uk/diyaccounting/submit/stacks/BackupStack.java", "utf8")).toContain(
      `.prefix("${EXPORT_PREFIX}")`,
    );
  });
});
