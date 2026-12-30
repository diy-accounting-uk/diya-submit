// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/deployCdkStackWorkflow.test.js

import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "js-yaml";

const workflow = load(readFileSync(".github/workflows/deploy-cdk-stack.yml", "utf8"));
const steps = workflow.jobs["deploy-stack"].steps;
const stepNamed = (start) => steps.find((step) => step.name?.startsWith(start));

const deploy = stepNamed("Deploy ${{");
const check = stepNamed("Check if ${{");
const removeLogGroup = stepNamed("Remove a provider log group");
const showStatus = steps.find((step) => step.name?.includes("own status after a deploy failure"));

// Runs a step's script with a stand-in for aws, and gives its output and the aws calls that it made.
function runStep(step, awsBody) {
  const folder = mkdtempSync(join(tmpdir(), "deploy-cdk-stack-"));
  writeFileSync(join(folder, "aws"), `#!/bin/bash\necho "$*" >> "${folder}/calls"\n${awsBody}\n`, { mode: 0o755 });
  const { status, stdout } = spawnSync("bash", ["-eo", "pipefail", "-c", step.run], {
    env: { PATH: `${folder}:/usr/bin:/bin`, STACK_NAME: "ci-set1-app-OpsStack", GITHUB_OUTPUT: join(folder, "output") },
    encoding: "utf8",
  });
  const calls = readFileSync(join(folder, "calls"), "utf8");
  rmSync(folder, { recursive: true, force: true });
  return { status, stdout, calls };
}

describe("deploy-cdk-stack.yml", () => {
  it.each([
    ["checks if the stack exists", check],
    ["removes a leftover log group", removeLogGroup],
    ["shows the stack's status", showStatus],
  ])("the step that %s names the stack that the job deploys", (_, step) => {
    expect(deploy.run).toContain('--stacks "$STACK_NAME"');
    expect(step.env.STACK_NAME).toBe(deploy.env.STACK_NAME);
    expect(step.run).toContain("STACK_NAME");
    expect(step.run).not.toMatch(/STACK_NAME=|\$\{\{/);
  });

  it("deploys a standing stack on a dispatch that does not say otherwise", () => {
    expect(workflow.on.workflow_dispatch.inputs["force-stack-deployment"].default).toBe("true");
  });

  const answering = (describeStacks) => `case "$2" in
    describe-stacks) ${describeStacks} ;;
    describe-log-groups) echo 1 ;;
  esac`;

  it("deletes a leftover log group when no stack of that name stands", () => {
    const { status, calls } = runStep(removeLogGroup, answering('echo "Stack with id ci-set1-app-OpsStack does not exist" >&2; exit 254'));
    expect(status).toBe(0);
    expect(calls).toContain(
      "logs delete-log-group --region eu-west-2 --log-group-name /aws/lambda/ci-set1-app-OpsStack-AwsCustomResourceProvider",
    );
  });

  it("keeps the log group of a standing stack, and of one that it cannot read", () => {
    expect(runStep(removeLogGroup, answering("echo 1")).calls).not.toContain("delete-log-group");
    const refused = runStep(removeLogGroup, answering('echo "Rate exceeded" >&2; exit 254'));
    expect(refused).toMatchObject({ status: 0, stdout: expect.stringContaining("could not be read: Rate exceeded") });
    expect(refused.calls).not.toContain("delete-log-group");
  });
});
