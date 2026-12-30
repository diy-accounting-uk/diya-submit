// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/deployCdkStackWorkflow.test.js

import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
function runStep(step, awsBody, stackName = "ci-set1-app-OpsStack") {
  const folder = mkdtempSync(join(tmpdir(), "deploy-cdk-stack-"));
  writeFileSync(join(folder, "aws"), `#!/bin/bash\necho "$*" >> "${folder}/calls"\n${awsBody}\n`, { mode: 0o755 });
  const { status, stdout } = spawnSync("bash", ["-eo", "pipefail", "-c", step.run], {
    env: {
      PATH: `${folder}:/usr/bin:/bin`,
      AWS_REGION: workflow.env.AWS_REGION,
      STACK_NAME: stackName,
      GITHUB_OUTPUT: join(folder, "output"),
    },
    encoding: "utf8",
  });
  const calls = readFileSync(join(folder, "calls"), "utf8");
  const output = existsSync(join(folder, "output")) ? readFileSync(join(folder, "output"), "utf8") : "";
  rmSync(folder, { recursive: true, force: true });
  return { status, stdout, calls, output };
}

// Each stack that the application and environment CDK apps make, with the region of the environment that it gets.
function stacksWithRegions() {
  const javaSource = (name) => readFileSync(`infra/main/java/co/uk/diyaccounting/submit/${name}.java`, "utf8");
  const apps = ["SubmitApplication", "SubmitEnvironment"].map(javaSource).join("\n");
  const stackIds = Object.fromEntries(
    [...`${javaSource("SubmitSharedNames")}\n${apps}`.matchAll(/(\w+StackId) = "%s-(\w+-\w+Stack)"/g)].map(([, name, id]) => [name, id]),
  );
  const regions = { primaryEnv: "eu-west-2", usEast1Env: "us-east-1" };
  const constructions = /new \w+Stack\(\s*app,\s*(?:"%s-(\w+-\w+Stack)"\.formatted\(\w+\)|(?:sharedNames\.)?(\w+)),[\s\S]*?\.env\((\w+)\)/g;
  return [...apps.matchAll(constructions)].map(([, id, name, environment]) => [`ci-set1-${id ?? stackIds[name]}`, regions[environment]]);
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

  it("reads every stack of the CDK apps", () => {
    const stacks = stacksWithRegions();
    const constructed = ["SubmitApplication", "SubmitEnvironment"].flatMap((name) =>
      readFileSync(`infra/main/java/co/uk/diyaccounting/submit/${name}.java`, "utf8").match(/new \w+Stack\(/g),
    );
    expect(stacks).toHaveLength(constructed.length);
    expect(stacks.map(([name]) => name).filter((name) => name.endsWith("undefined"))).toEqual([]);
    expect(new Set(stacks.map(([, region]) => region))).toEqual(new Set(["eu-west-2", "us-east-1"]));
  });

  it.each(stacksWithRegions())("looks for %s in %s, where it stands", (stackName, region) => {
    const standingIn = `[[ "$*" == *"--region ${region} "* ]] && echo "${stackName}"; exit 0`;
    const { status, calls, output } = runStep(check, standingIn, stackName);
    expect(status).toBe(0);
    expect(calls.match(/--region \S+/g)).toEqual([`--region ${region}`]);
    expect(output).toBe("skipStaticStackDeployment=true\n");
  });

  it("does not skip a stack that does not stand", () => {
    expect(runStep(check, "exit 0", "ci-set1-app-EdgeStack").output).toBe("skipStaticStackDeployment=false\n");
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
