// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { load } from "js-yaml";
import { parseItems } from "../../../scripts/lib/video/youtubeQueue.mjs";
import { checkComparison, parseRequest, RefusedRequest, requestIdOf, runRequest } from "../../../scripts/video-request.mjs";

const ID = "20260102T030405Z-0a1f";
const BRANCH = `claude/video-request-${ID}`;
const SHA = "a".repeat(40);
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const ITEM = { script: "submit-return", run: 52268226180, videoId: null, replaces: "1dLr2i1tzUk", left: ["captions", "thumbnail"] };

const capture = (inputs) => ({ request: ID, workflow: "video-capture", inputs });
const queue = (inputs) => ({ request: ID, workflow: "youtube-queue", inputs });
const CAPTURE = { "script": "submit-return", "environment-name": "simulator" };
const BUDGET = { "step": "budget", "queue-units": "0", "queue-uploads": "0" };
const UPLOAD = { "step": "upload", "queue-units": "1300", "queue-uploads": "2", "items": JSON.stringify([ITEM]) };
const parse = (request, branch = BRANCH) => parseRequest({ branch, text: JSON.stringify(request) });

describe("the branch of a request", () => {
  test("gives the request id", () => {
    expect(requestIdOf(BRANCH)).toBe(ID);
  });

  test.each([
    "claude/video-request-",
    "claude/video-request-20260102T030405Z",
    "claude/video-request-20260102T030405Z-0A1F",
    `${BRANCH}-2`,
    `x/${BRANCH}`,
    "main",
  ])("is refused as %s", (branch) => {
    expect(() => requestIdOf(branch)).toThrow(RefusedRequest);
  });

  const added = { filename: "video-request.md", status: "added" };

  test("holds one commit that adds the one file", () => {
    expect(() => checkComparison({ ahead_by: 1, behind_by: 3, files: [added] })).not.toThrow();
  });

  test.each([
    ["two commits", { ahead_by: 2, files: [added] }],
    ["a second file", { ahead_by: 1, files: [added, { filename: "package.json", status: "modified" }] }],
    ["another file", { ahead_by: 1, files: [{ filename: "README.md", status: "added" }] }],
    ["a changed file", { ahead_by: 1, files: [{ ...added, status: "modified" }] }],
    ["no file", { ahead_by: 1, files: [] }],
    ["no list of files", { ahead_by: 1 }],
  ])("is refused with %s", (name, comparison) => {
    expect(() => checkComparison(comparison)).toThrow(RefusedRequest);
  });
});

describe("a request that starts a workflow", () => {
  test("records a script", () => {
    expect(parse(capture(CAPTURE))).toEqual({ file: "video-capture.yml", inputs: { ...CAPTURE, request: ID } });
  });

  test.each(["", COMMIT, `${COMMIT} ${SHA}`])("records with the needed commits '%s'", (needs) => {
    expect(parse(capture({ ...CAPTURE, needs })).inputs.needs).toBe(needs);
  });

  test("reads the budget with no items", () => {
    expect(parse(queue(BUDGET))).toEqual({ file: "youtube-queue.yml", inputs: { ...BUDGET, request: ID } });
  });

  test("uploads the named items, with a figure by hand", () => {
    expect(parse(queue({ ...UPLOAD, used: "4000" }))).toEqual({
      file: "youtube-queue.yml",
      inputs: { ...UPLOAD, used: "4000", request: ID },
    });
  });

  test.each([
    ["the proof list", { ...ITEM, proof: true }],
    ["what is not known", { script: "tour", run: null, videoId: null, replaces: null, left: null }],
    ["the run as text", { ...ITEM, run: "52268226180" }],
    ["no step left", { ...ITEM, left: [] }],
  ])("takes an item with %s", (name, item) => {
    expect(() => parse(queue({ ...UPLOAD, items: JSON.stringify([item]) }))).not.toThrow();
  });

  test("takes as many items as the queue does, and no more", () => {
    const itemsOf = (count) => JSON.stringify(Array.from({ length: count }, (_, index) => ({ ...ITEM, script: `s${index}` })));
    expect(parse(queue({ ...UPLOAD, items: itemsOf(20) })).inputs.items).toBe(itemsOf(20));
    expect(parseItems(itemsOf(20))).toHaveLength(20);
    expect(() => parse(queue({ ...UPLOAD, items: itemsOf(21) }))).toThrow(RefusedRequest);
    expect(() => parseItems(itemsOf(21))).toThrow(/1 to 20/);
  });

  test("may repeat its id as an input", () => {
    expect(parse(capture({ ...CAPTURE, request: ID })).inputs.request).toBe(ID);
  });
});

describe("a request that is refused", () => {
  test.each([
    ["no JSON", "start it"],
    ["JSON in a code fence", `\`\`\`json\n${JSON.stringify(capture(CAPTURE))}\n\`\`\``],
    ["an array", "[]"],
    ["null", "null"],
    ["a long text", JSON.stringify(capture(CAPTURE)).padEnd(50_001)],
  ])("holds %s", (name, text) => {
    expect(() => parseRequest({ branch: BRANCH, text })).toThrow(RefusedRequest);
  });

  test.each([
    ["the id of another branch", { ...capture(CAPTURE), request: "20260102T030405Z-ffff" }],
    ["another field", { ...capture(CAPTURE), ref: "other" }],
    ["no inputs", { request: ID, workflow: "video-capture" }],
    ["inputs that are a list", capture([])],
    ["another workflow", { ...capture(CAPTURE), workflow: "deploy" }],
    ["a workflow file", { ...capture(CAPTURE), workflow: "video-capture.yml" }],
    ["a path as the workflow", { ...capture(CAPTURE), workflow: "../video-capture" }],
    ["a name that each object has", { ...capture(CAPTURE), workflow: "constructor" }],
    ["another id as an input", capture({ ...CAPTURE, request: "20260102T030405Z-ffff" })],
    ["an input of the workflow that a request does not take", capture({ ...CAPTURE, "deployment-name": "prod-abc" })],
    ["an input that each object has", capture({ ...CAPTURE, constructor: "x" })],
    ["an input of the other workflow", capture({ ...CAPTURE, step: "upload" })],
    ["no script", capture({ "environment-name": "ci" })],
    ["no environment", capture({ script: "tour" })],
    ["a shell command as the script", capture({ ...CAPTURE, script: "tour; id" })],
    ["a path as the script", capture({ ...CAPTURE, script: "../tour" })],
    ["a line end after the script", capture({ ...CAPTURE, script: "tour\n" })],
    ["a list as the script", capture({ ...CAPTURE, script: ["tour"] })],
    ["another environment", capture({ ...CAPTURE, "environment-name": "(auto)" })],
    ["a short commit", capture({ ...CAPTURE, needs: "0123456" })],
    ["commits with a comma", capture({ ...CAPTURE, needs: `${COMMIT},${SHA}` })],
    ["another step", queue({ ...BUDGET, step: "delete" })],
    ["no sum of units", queue({ "step": "budget", "queue-uploads": "0" })],
    ["a sum that is a number", queue({ ...BUDGET, "queue-units": 100 })],
    ["a negative sum", queue({ ...BUDGET, "queue-uploads": "-1" })],
    ["an empty figure by hand", queue({ ...BUDGET, used: "" })],
    ["an upload with no items", queue({ ...UPLOAD, items: undefined })],
    ["items that are no text", queue({ ...UPLOAD, items: [ITEM] })],
    ["items that are no list", queue({ ...UPLOAD, items: JSON.stringify(ITEM) })],
    ["too many items", queue({ ...UPLOAD, items: JSON.stringify(Array(101).fill(ITEM)) })],
  ])("holds %s", (name, request) => {
    expect(() => parse(request)).toThrow(RefusedRequest);
  });

  test.each([
    ["a missing field", { script: "tour", run: 1, videoId: null, replaces: null }],
    ["another field", { ...ITEM, title: "x" }],
    ["another step", { ...ITEM, left: ["delete"] }],
    ["a step twice", { ...ITEM, left: ["public", "public"] }],
    ["proof as false", { ...ITEM, proof: false }],
    ["a video id of the wrong length", { ...ITEM, videoId: "abc" }],
    ["a run that is no id", { ...ITEM, run: "1/logs" }],
    ["no script", { ...ITEM, script: null }],
    ["null in its place", null],
  ])("holds an item with %s", (name, item) => {
    expect(() => parse(queue({ ...UPLOAD, items: JSON.stringify([item]) }))).toThrow("the input items does not have its form");
  });

  test("is not repeated in the message", () => {
    const hostile = "\n::add-mask::hostile";
    const requests = [
      { ...capture(CAPTURE), workflow: hostile },
      capture({ ...CAPTURE, [hostile]: "x" }),
      capture({ ...CAPTURE, script: hostile }),
      { ...capture(CAPTURE), request: hostile },
    ];
    for (const request of requests) {
      let message = "";
      try {
        parse(request);
      } catch (error) {
        ({ message } = error);
      }
      expect(message).not.toBe("");
      expect(message).not.toMatch(/hostile|::|\n/);
    }
  });
});

function github({ text = JSON.stringify(capture(CAPTURE)), files, failing = [] } = {}) {
  const calls = [];
  const fetchImpl = async (url, { method, body, headers }) => {
    const path = url.replace("https://api.example/repos/owner/repo", "");
    calls.push({ method, path, body: body && JSON.parse(body), authorization: headers.authorization });
    if (failing.includes(method)) return new Response("secret detail", { status: 422 });
    if (path.startsWith("/compare/"))
      return Response.json({ ahead_by: 1, files: files ?? [{ filename: "video-request.md", status: "added" }] });
    if (path.startsWith("/contents/")) return new Response(text);
    return new Response(null, { status: 204 });
  };
  const run = (branch = BRANCH) =>
    runRequest({ branch, sha: SHA, repository: "owner/repo", apiUrl: "https://api.example", token: "t", fetchImpl });
  return { calls, run, steps: () => calls.map(({ method, path }) => `${method} ${path}`) };
}

const READS = [`GET /compare/main...${SHA}`, `GET /contents/video-request.md?ref=${SHA}`];
const DELETION = `DELETE /git/refs/heads/${BRANCH}`;

describe("the run of a request", () => {
  test("reads the pushed commit, deletes the branch, then starts the workflow on main", async () => {
    const { calls, run, steps } = github();
    await run();
    expect(steps()).toEqual([...READS, DELETION, "POST /actions/workflows/video-capture.yml/dispatches"]);
    expect(calls.at(-1).body).toEqual({ ref: "main", inputs: { ...CAPTURE, request: ID } });
    expect(calls.every(({ authorization }) => authorization === "Bearer t")).toBe(true);
  });

  test("deletes the branch of a refused request and starts nothing", async () => {
    const { run, steps } = github({ text: "{}" });
    await expect(run()).rejects.toThrow(RefusedRequest);
    expect(steps()).toEqual([...READS, DELETION]);
  });

  test("reads no file of a branch that changes another one, and deletes the branch", async () => {
    const { run, steps } = github({ files: [{ filename: "package.json", status: "modified" }] });
    await expect(run()).rejects.toThrow(RefusedRequest);
    expect(steps()).toEqual([READS[0], DELETION]);
  });

  test("deletes a branch whose name holds no request id, by its whole name", async () => {
    const { run, steps } = github();
    await expect(run("claude/video-request-x#y")).rejects.toThrow(RefusedRequest);
    expect(steps()).toEqual(["DELETE /git/refs/heads/claude/video-request-x%23y"]);
  });

  test("touches no other branch", async () => {
    const { run, steps } = github();
    await expect(run("main")).rejects.toThrow(RefusedRequest);
    expect(steps()).toEqual([]);
  });

  test("starts nothing when the branch is gone, so a second try does not start it twice", async () => {
    const { run, steps } = github({ failing: ["DELETE"] });
    await expect(run()).rejects.toThrow("GitHub answered 422 to DELETE for git");
    expect(steps()).toEqual([...READS, DELETION]);
  });

  test("fails when the workflow does not start, without the answer's text", async () => {
    await expect(github({ failing: ["POST"] }).run()).rejects.toThrow(/^GitHub answered 422 to POST for actions$/);
  });
});

describe("video-request.yml", () => {
  const text = readFileSync(".github/workflows/video-request.yml", "utf8");
  const workflow = load(text);
  const [job] = Object.values(workflow.jobs);

  test("runs on a push of a request's branch alone", () => {
    expect(workflow.on).toEqual({ push: { branches: ["claude/video-request-*"] } });
  });

  test("holds the dispatch and the deletion of the branch, and no other permission", () => {
    expect(Object.keys(workflow.jobs)).toHaveLength(1);
    expect(workflow.permissions).toEqual({});
    expect(job.permissions).toEqual({ actions: "write", contents: "write" });
  });

  test("checks out main, and keeps no credentials for git", () => {
    const checkouts = job.steps.filter((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkouts.map((step) => step.with)).toEqual(checkouts.map(() => ({ "ref": "main", "persist-credentials": false })));
    expect(checkouts).not.toHaveLength(0);
  });

  test("puts no expression in the text of a shell script", () => {
    expect(job.steps.map((step) => step.run ?? "").join("\n")).not.toContain("${{");
  });
});
