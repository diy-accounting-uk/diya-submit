// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/cdkDeployWatched.test.js
// The script and the watchdog as they are, with stand-ins on PATH for npx (the deploy), aws (CloudFormation), sleep and
// date. The node stand-in runs the real node for the watchdog. No test reads the machine's clock: the date stand-in
// moves one second each time it is asked, and the watchdog's own waits move its clock on from there.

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

// Ends a test that hangs. No result depends on it.
const HANG_LIMIT_MS = 5 * 60 * 1000;

const ROUND_MS = 5 * 60 * 1000;
// Twice the 15 minutes after which the watchdog stops a deploy that stalls.
const ROUNDS_OF_A_WAIT = 6;

const FIRST_SECOND = Date.parse("2026-01-01T12:00:00Z") / 1000;
// The second round starts at 10 minutes, so its reads end after the 15 minutes.
const SLOW_READS_MS = 6 * 60 * 1000;

// Replaces the watchdog's clock and its wait. Each wait starts a round, so the wait after round 6 says that round 6 was
// judged.
const CLOCK = `
import { appendFileSync, existsSync } from "node:fs";
const startedAt = Number(process.argv[process.argv.indexOf("--started-at") + 1]);
let waitedMs = 0;
Date.now = () => startedAt + waitedMs + (existsSync(process.env.SLOW_READS_FILE) ? ${SLOW_READS_MS} : 0);
Atomics.wait = (array, index, value, ms) => {
  waitedMs += ms;
  appendFileSync(process.env.WAITS_FILE, "wait\\n");
  return "timed-out";
};
`;

// Each try is what one run of npx does: "ok" and a number exit at once, "hang" changes nothing and waits, and "stuck"
// and "slow" change the stack named in `changes` and wait. "late" waits too: its change comes after the second round has
// read that stack, and the other reads of that round are slow. The watchdog of a try starts when npx has done its part. A
// wait ends by itself with exit 0 when the watchdog has judged ROUNDS_OF_A_WAIT rounds. A watchdog that ends before that and
// leaves the deploy running fails the test.
async function run({ tries, args = [], stacks = "app", changes = "app", inProgressPolls = 0, refused = "", manifest }) {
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
  writeFileSync(join(folder, "clock.mjs"), CLOCK);
  const standIn = (name, body) => writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  standIn(
    "node",
    `if [[ "$1" == *watchdog* ]]; then
       echo watched >> "${folder}/watched"; try=$(wc -l < "${folder}/watched")
       echo $$ > "${folder}/new-pid"; mv "${folder}/new-pid" "${folder}/watchdog-$try"
       until [ -e "${folder}/changed-$try" ]; do /bin/sleep 0.02; done
       export WAITS_FILE="${folder}/waits-$try" SLOW_READS_FILE="${folder}/slow-reads"
       exec "${process.execPath}" --import "${folder}/clock.mjs" "$@" --interval-ms ${ROUND_MS}
     fi
     exec "${process.execPath}" "$@"`,
  );
  standIn("date", `echo asked >> "${folder}/seconds"; exec /bin/date -u -d "@$((${FIRST_SECOND} + $(wc -l < "${folder}/seconds")))" "$@"`);
  standIn("sleep", `echo sleep >> "${folder}/sleeps"`);
  standIn(
    "npx",
    `echo "$*" >> "${folder}/tries"
     try=$(wc -l < "${folder}/tries"); plan=$(echo "${tries.join(" ")}" | cut -d' ' -f"$try")
     case "$plan" in
       ok) echo none > "${folder}/state"; exit 0 ;;
       hang|stuck|slow|late)
         date +%Y-%m-%dT%H:%M:%SZ > "${folder}/changed-at"; echo "$plan" > "${folder}/state"; touch "${folder}/changed-$try"
         until [ "$(cat "${folder}/waits-$try" 2>/dev/null | wc -l)" -gt ${ROUNDS_OF_A_WAIT} ]; do
           if [ -e "${folder}/watchdog-$try" ] && ! kill -0 "$(cat "${folder}/watchdog-$try")" 2>/dev/null; then touch "${folder}/left-running"; exit 98; fi
           /bin/sleep 0.05
         done
         exit 0 ;;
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
       describe-stack-events)
         if [ "$(cat "${folder}/state")" = late ] && [ "$(wc -l < "${folder}/waits-1")" -eq 2 ]; then
           date +%Y-%m-%dT%H:%M:%SZ > "${folder}/changed-at"; echo slow > "${folder}/state"; touch "${folder}/slow-reads"
         fi
         if [ -n "$changed" ]; then echo '{"StackEvents": [{"Timestamp": "'"$changed"'"}]}'; else echo '{"StackEvents": []}'; fi ;;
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
  const isLeftRunning = existsSync(join(folder, "left-running"));
  rmSync(folder, { recursive: true, force: true });
  if (isLeftRunning) throw new Error(`The watchdog ended and did not stop the deploy:\n${output}`);
  return outcome;
}

describe.concurrent.skipIf(!hasSetsid())("cdk deploy under the stall watchdog", { timeout: HANG_LIMIT_MS }, () => {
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
      const { exitCode, tries, output } = await run({ tries: ["hang"], refused });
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
    const { exitCode, tries } = await run({ tries: ["slow"] });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 0, tries: 1 });
  });

  test("the wait for a later stack never stops a deploy whose first stack has started", async () => {
    const { exitCode, tries } = await run({ tries: ["slow"], stacks: "app later" });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 0, tries: 1 });
  });

  test("a change that comes while a slow round is still reading does not stop a deploy", async () => {
    const { exitCode, tries } = await run({ tries: ["late"] });
    expect({ exitCode, tries: tries.length }).toEqual({ exitCode: 0, tries: 1 });
  });

  const dependencyFirst = {
    artifacts: {
      app: { type: "aws:cloudformation:stack", dependencies: ["base"] },
      base: { type: "aws:cloudformation:stack" },
    },
  };

  test("a change to a stack that the named one depends on counts as a start", async () => {
    const { exitCode, tries } = await run({ tries: ["slow"], changes: "base", manifest: dependencyFirst });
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
