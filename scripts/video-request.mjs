#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/video-request.mjs
//
// Reads the request on a pushed claude/video-request-<request> branch, deletes the branch, and
// starts the workflow that the request names, on main. The branch holds one commit more than main,
// and that commit adds one file, video-request.md, which is one JSON object and nothing else:
//   {"request": "<the id in the branch name>", "workflow": "video-capture" | "youtube-queue", "inputs": {...}}
// Each input is a string, as workflow_dispatch takes it. The input `request` comes from the id.
//
// What the branch holds is data. A message of this script never repeats it, because a line of a
// log can be a command to the runner.
//
// usage (video-request.yml): node scripts/video-request.mjs
// It reads GITHUB_REPOSITORY, GITHUB_REF_NAME, GITHUB_SHA, GITHUB_API_URL and GH_TOKEN, and exits 1 when it starts nothing.

import { pathToFileURL } from "node:url";

export const REQUEST_FILE = "video-request.md";
export const BRANCH_PREFIX = "claude/video-request-";
export const LEFT_STEPS = ["captions", "thumbnail", "public", "unlist", "playlist"];

const REQUEST_ID = /^\d{8}T\d{6}Z-[0-9a-f]{4}$/;
const SCRIPT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const MAX_FILE_CHARACTERS = 50_000;
const MAX_SCRIPT_CHARACTERS = 100;
// The most items of one run of youtube-queue.yml, which takes this number from here. One notice holds every item
// of a run on one line, and a line of about 4,096 characters is known to arrive whole.
export const MAX_ITEMS = 20;

/** A request that starts nothing. Its message holds no word of the request. */
export class RefusedRequest extends Error {}

function refuse(reason) {
  throw new RefusedRequest(reason);
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const matches = (pattern) => (value) => pattern.test(value);
const isOneOf =
  (...values) =>
  (value) =>
    values.includes(value);
const isScriptName = (value) => typeof value === "string" && value.length <= MAX_SCRIPT_CHARACTERS && SCRIPT_NAME.test(value);
const isVideoId = (value) => typeof value === "string" && VIDEO_ID.test(value);
const isRun = (value) => (Number.isSafeInteger(value) && value > 0) || (typeof value === "string" && /^[1-9]\d{0,15}$/.test(value));
const isLeft = (value) => Array.isArray(value) && new Set(value).size === value.length && value.every((step) => LEFT_STEPS.includes(step));
const orNull = (check) => (value) => value === null || check(value);

const ITEM_FIELDS = {
  script: isScriptName,
  run: orNull(isRun),
  videoId: orNull(isVideoId),
  replaces: orNull(isVideoId),
  left: orNull(isLeft),
};

function isItem(item) {
  if (!isObject(item)) return false;
  const { proof, ...fields } = item;
  if ("proof" in item && proof !== true) return false;
  return (
    Object.keys(fields).length === Object.keys(ITEM_FIELDS).length &&
    Object.entries(ITEM_FIELDS).every(([name, check]) => Object.hasOwn(fields, name) && check(fields[name]))
  );
}

function isItems(value) {
  let items;
  try {
    items = JSON.parse(value);
  } catch {
    return false;
  }
  return Array.isArray(items) && items.length <= MAX_ITEMS && items.every(isItem);
}

const WORKFLOWS = new Map([
  [
    "video-capture",
    {
      file: "video-capture.yml",
      required: ["script", "environment-name"],
      inputs: {
        "script": isScriptName,
        "environment-name": isOneOf("ci", "prod", "simulator"),
        "needs": matches(/^(?:[0-9a-f]{40}(?: [0-9a-f]{40}){0,49})?$/),
      },
    },
  ],
  [
    "youtube-queue",
    {
      file: "youtube-queue.yml",
      required: ["step", "queue-units", "queue-uploads"],
      inputs: {
        "step": isOneOf("budget", "upload", "public"),
        "items": isItems,
        "queue-units": matches(/^\d{1,6}$/),
        "queue-uploads": matches(/^\d{1,4}$/),
        "used": matches(/^\d{1,6}$/),
      },
    },
  ],
]);

/** The request id in the name of a request's branch. */
export function requestIdOf(branch) {
  const id = branch.startsWith(BRANCH_PREFIX) ? branch.slice(BRANCH_PREFIX.length) : "";
  if (!REQUEST_ID.test(id)) refuse("the branch name holds no request id");
  return id;
}

/** Refuses a branch that holds anything but the one added file. */
export function checkComparison({ ahead_by: commits, files }) {
  const [file] = files ?? [];
  if (commits !== 1 || files?.length !== 1 || file.filename !== REQUEST_FILE || file.status !== "added") {
    refuse(`the branch is not main with one commit that adds ${REQUEST_FILE} alone`);
  }
}

/**
 * The workflow file and the inputs to start it with.
 * @param {{ branch: string, text: string }} pushed the branch's name and the text of its request file
 * @returns {{ file: string, inputs: Record<string, string> }}
 */
export function parseRequest({ branch, text }) {
  const id = requestIdOf(branch);
  if (text.length > MAX_FILE_CHARACTERS) refuse(`${REQUEST_FILE} is too long`);
  let request;
  try {
    request = JSON.parse(text);
  } catch {
    refuse(`${REQUEST_FILE} is not one JSON object`);
  }
  if (!isObject(request)) refuse(`${REQUEST_FILE} is not one JSON object`);
  if (Object.keys(request).sort().join() !== "inputs,request,workflow") {
    refuse("the request does not hold request, workflow and inputs alone");
  }
  if (request.request !== id) refuse("the request id is not the one in the branch name");
  const workflow = WORKFLOWS.get(request.workflow);
  if (!workflow) refuse(`the workflow is not one of ${[...WORKFLOWS.keys()].join(", ")}`);
  if (!isObject(request.inputs)) refuse("inputs is not an object");

  const { request: inputId = id, ...given } = request.inputs;
  if (inputId !== id) refuse("the input request is not the request id");
  if (Object.keys(given).some((name) => !Object.hasOwn(workflow.inputs, name))) refuse("an input is not one that the workflow takes");
  for (const [name, isValid] of Object.entries(workflow.inputs)) {
    if (!Object.hasOwn(given, name)) {
      if (workflow.required.includes(name)) refuse(`the input ${name} is missing`);
    } else if (typeof given[name] !== "string" || !isValid(given[name])) {
      refuse(`the input ${name} does not have its form`);
    }
  }
  if (["upload", "public"].includes(given.step) && !given.items) refuse("the input items is missing");
  return { file: workflow.file, inputs: { ...given, request: id } };
}

function githubApi({ apiUrl, repository, token, fetchImpl }) {
  return async (method, path, { body, accept = "application/vnd.github+json" } = {}) => {
    const response = await fetchImpl(`${apiUrl}/repos/${repository}${path}`, {
      method,
      headers: {
        "accept": accept,
        "authorization": `Bearer ${token}`,
        "x-github-api-version": "2022-11-28",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} for ${path.split("/")[1]}`);
    return response;
  };
}

async function readRequest({ api, branch, sha }) {
  requestIdOf(branch);
  checkComparison(await (await api("GET", `/compare/main...${sha}`)).json());
  const file = await api("GET", `/contents/${REQUEST_FILE}?ref=${sha}`, { accept: "application/vnd.github.raw+json" });
  return parseRequest({ branch, text: await file.text() });
}

/**
 * Reads the request, deletes its branch whether or not it is good, and starts its workflow. The
 * branch goes before the start, so a second try of one push finds no branch and starts nothing.
 */
export async function runRequest({ branch, sha, repository, apiUrl, token, fetchImpl = fetch }) {
  if (!branch.startsWith(BRANCH_PREFIX)) refuse("the branch is not a request's branch");
  const api = githubApi({ apiUrl, repository, token, fetchImpl });
  let request;
  let failure;
  try {
    request = await readRequest({ api, branch, sha });
  } catch (error) {
    failure = error;
  }
  try {
    await api("DELETE", `/git/refs/heads/${branch.split("/").map(encodeURIComponent).join("/")}`);
  } catch (error) {
    throw failure ? new AggregateError([failure, error], `${failure.message}; ${error.message}`) : error;
  }
  if (failure) throw failure;
  await api("POST", `/actions/workflows/${request.file}/dispatches`, { body: { ref: "main", inputs: request.inputs } });
  return request;
}

async function main() {
  const { GITHUB_REPOSITORY, GITHUB_REF_NAME, GITHUB_SHA, GITHUB_API_URL, GH_TOKEN } = process.env;
  try {
    const { file, inputs } = await runRequest({
      branch: GITHUB_REF_NAME,
      sha: GITHUB_SHA,
      repository: GITHUB_REPOSITORY,
      apiUrl: GITHUB_API_URL,
      token: GH_TOKEN,
    });
    console.log(`Started ${file} on main for the request ${inputs.request}.`);
  } catch (error) {
    console.log(`::error::${error instanceof RefusedRequest ? "Refused: " : ""}${error.message}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
