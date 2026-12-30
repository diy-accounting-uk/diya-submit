// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/cdkDeployWatched.test.js
// The script and the watchdog as they are, with stand-ins on PATH for npx (the deploy), aws (CloudFormation) and sleep.
// The node stand-in runs the real node, and gives the watchdog a poll and a threshold of a fraction of a second.

import { describe, test, expect } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT = resolve("scripts/ci/cdk-deploy-watched.sh");

// The script runs on GitHub's Linux runners. macOS has no setsid.
const hasSetsid = () => !spawnSync("setsid", ["--version"]).error;

const RESOURCES = {
  none: [],
  stuck: [{ LogicalResourceId: "Alarm", ResourceType: "AWS::CloudWatch::Alarm", ResourceStatus: "CREATE_IN_PROGRESS" }],
  slow: [
    {
      LogicalResourceId: "Distribution",
      PhysicalResourceId: "E1",
      ResourceType: "AWS::CloudFront::Distribution",
      ResourceStatus: "CREATE_IN_PROGRESS",
    },
  ],
};

// Each try is what one run of npx does: "ok" and a number exit at once, "hang" changes nothing and waits, and "stuck"
// and "slow" change the stack named in `changes` and wait. A wait ends by itself after `waitSeconds`, with exit 0.
async function run({ tries, args = [], stacks = "app", changes = "app", inProgressPolls = 0, refused = "", waitSeconds = 20, manifest }) {
  const folder = mkdtempSync(join(tmpdir(), "cdk-deploy-watched-"));
  const bin = join(folder, "bin");
  mkdirSync(bin);
  mkdirSync(join(folder, "cdk"));
  mkdirSync(join(folder, "cdk.out"));
  writeFileSync(join(folder, "cdk", "cdk.json"), JSON.stringify({ output: "../cdk.out" }));
  if (manifest) writeFileSync(join(folder, "cdk.out", "manifest.json"), JSON.stringify(manifest));
  for (const [name, resources] of Object.entries(RESOURCES)) {
    writeFileSync(join(folder, `${name}.json`), JSON.stringify({ StackResourceSummaries: resources }));
  }
  const standIn = (name, body) => writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  standIn(
    "node",
    `if [[ "$1" == *watchdog* ]]; then exec "${process.execPath}" "$@" --interval-ms 50 --threshold-ms 600; fi\nexec "${process.execPath}" "$@"`,
  );
  standIn("sleep", `echo sleep >> "${folder}/sleeps"`);
  standIn(
    "npx",
    `echo "$*" >> "${folder}/tries"
     plan=$(echo "${tries.join(" ")}" | cut -d' ' -f"$(wc -l < "${folder}/tries")")
     case "$plan" in
       ok) echo none > "${folder}/state"; exit 0 ;;
       hang|stuck|slow) echo "$plan" > "${folder}/state"; date -u +%Y-%m-%dT%H:%M:%S.%3NZ > "${folder}/changed-at"; exec /bin/sleep ${waitSeconds} ;;
       *) exit "$plan" ;;
     esac`,
  );
  standIn(
    "aws",
    `operation="$2"; stack=""; for ((i = 1; i <= $#; i++)); do if [ "\${!i}" = "--stack-name" ]; then j=$((i + 1)); stack="\${!j}"; fi; done
     if [ "$operation" = "${refused}" ]; then echo "An error occurred (AccessDenied): not authorized to perform $operation" >&2; exit 254; fi
     if [ "$operation" = "list-stacks" ]; then
       echo poll >> "${folder}/polls"
       if [ "$(wc -l < "${folder}/polls")" -le ${inProgressPolls} ]; then printf 'another\\tapp\\n'; fi
       exit 0
     fi
     state=$(cat "${folder}/state" 2>/dev/null || echo none)
     if [ "$stack" != "${changes}" ]; then echo "Stack with id $stack does not exist" >&2; exit 254; fi
     changed=""; if [ "$state" = stuck ] || [ "$state" = slow ]; then changed=$(cat "${folder}/changed-at"); else state=none; fi
     case "$operation" in
       list-stack-resources) cat "${folder}/$state.json" ;;
       list-change-sets) echo '{"Summaries": []}' ;;
       describe-stack-events) if [ -n "$changed" ]; then echo '{"StackEvents": [{"Timestamp": "'"$changed"'"}]}'; else echo '{"StackEvents": []}'; fi ;;
     esac`,
  );
  const child = spawn(SCRIPT, ["--stacks", stacks, "--regions", "eu-west-2", "--", "npx", "cdk", "deploy", ...args], {
    cwd: join(folder, "cdk"),
    env: { PATH: `${bin}:/usr/bin:/bin`, RUNNER_TEMP: folder },
  });
  let output = "";
  child.stdout.on("data", (data) => (output += data));
  child.stderr.on("data", (data) => (output += data));
  const exitCode = await new Promise((done) => child.on("close", done));
  const linesOf = (name) => (existsSync(join(folder, name)) ? readFileSync(join(folder, name), "utf8").trim().split("\n") : []);
  const outcome = { exitCode, output, tries: linesOf("tries"), polls: linesOf("polls").length, sleeps: linesOf("sleeps").length };
  rmSync(folder, { recursive: true, force: true });
  return outcome;
}

describe.concurrent.skipIf(!hasSetsid())("cdk deploy under the stall watchdog", { timeout: 30000 }, () => {
  test("a deploy that succeeds runs once, with its arguments as given", async () => {
    const { exitCode, tries } = await run({ tries: ["ok"], args: ["a stack", "--exclusively"] });
    expect(exitCode).toBe(0);
    expect(tries).toEqual(["cdk deploy a stack --exclusively"]);
  });

  test("a deploy that fails by itself keeps its exit code and gets no second try", async () => {
    const { exitCode, tries } = await run({ tries: ["7", "ok"] });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 7, tries: 1 });
  });

  test("a deploy with a stuck resource is stopped, and its second try succeeds", async () => {
    const { exitCode, tries, output } = await run({ tries: ["stuck", "ok"] });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 0, tries: 2 });
    expect(output).toContain("Alarm (AWS::CloudWatch::Alarm) has been CREATE_IN_PROGRESS");
  });

  test("a deploy that makes no change set is stopped, and its second try succeeds", async () => {
    const { exitCode, tries, output } = await run({ tries: ["hang", "ok"] });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 0, tries: 2 });
    expect(output).toContain("No stack of the deploy (app) has a new event, a new change set or a changed resource");
  });

  test("the second try waits until no stack of the deploy is in progress", async () => {
    const { exitCode, polls, sleeps } = await run({ tries: ["stuck", "ok"], inProgressPolls: 3 });
    expect({ exitCode, polls, sleeps }).toEqual({ exitCode: 0, polls: 4, sleeps: 3 });
  });

  test("a stack that never settles is named, and gets no second try", async () => {
    const { exitCode, tries, output } = await run({ tries: ["stuck", "ok"], inProgressPolls: 1000 });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 1, tries: 1 });
    expect(output).toContain("there is no second try: app (eu-west-2)");
  });

  test("two stalls fail the step", async () => {
    const { exitCode, tries, output } = await run({ tries: ["stuck", "hang", "ok"] });
    expect(exitCode).not.toBe(0);
    expect(tries).toHaveLength(2);
    expect(output).toContain("stopped by the stall watchdog on its second try");
  });

  test("a second try that fails by itself gives its own exit code", async () => {
    expect((await run({ tries: ["hang", "9"] })).exitCode).toBe(9);
  });

  test.each(["list-stack-resources", "list-change-sets", "describe-stack-events"])(
    "a refused %s is logged once and stops no deploy that has changed nothing",
    async (refused) => {
      const { exitCode, tries, output } = await run({ tries: ["hang"], refused, waitSeconds: 3 });
      expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 0, tries: 1 });
      expect(output.match(/cannot use/g)).toHaveLength(1);
      expect(output).toContain(`not authorized to perform ${refused}`);
    },
  );

  test("a refused list-stacks fails the step, because the stacks may still be changing", async () => {
    const { exitCode, tries } = await run({ tries: ["hang", "ok"], refused: "list-stacks" });
    expect(exitCode).not.toBe(0);
    expect(tries).toHaveLength(1);
  });

  test("one long resource with a physical id never stops a deploy", async () => {
    const { exitCode, tries } = await run({ tries: ["slow"], waitSeconds: 3 });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 0, tries: 1 });
  });

  test("the wait for a later stack never stops a deploy whose first stack has started", async () => {
    const { exitCode, tries } = await run({ tries: ["slow"], stacks: "app later", waitSeconds: 3 });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 0, tries: 1 });
  });

  const dependencyFirst = {
    artifacts: {
      app: { type: "aws:cloudformation:stack", dependencies: ["base"] },
      base: { type: "aws:cloudformation:stack" },
    },
  };

  test("a change to a stack that the named one depends on counts as a start", async () => {
    const { exitCode, tries } = await run({ tries: ["slow"], changes: "base", manifest: dependencyFirst, waitSeconds: 3 });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 0, tries: 1 });
  });

  test("an exclusive deploy does not count a change to a stack that the named one depends on", async () => {
    const { tries } = await run({ tries: ["slow", "ok"], changes: "base", manifest: dependencyFirst, args: ["--exclusively"] });
    expect(tries).toHaveLength(2);
  });

  test("a call with no deploy command is refused", async () => {
    const child = spawn(SCRIPT, ["--stacks", "app", "--regions", "eu-west-2"], { env: { PATH: "/usr/bin:/bin" } });
    expect(await new Promise((done) => child.on("close", done))).toBe(2);
  });
});
