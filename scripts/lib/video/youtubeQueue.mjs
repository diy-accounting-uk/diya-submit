// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/lib/video/youtubeQueue.mjs
//
// The steps `upload` and `public` of youtube-queue.yml, for the items that its input names. An item is one
// recording of one script: {"script", "run", "videoId", "replaces", "left"}, with null for what is not
// known, and "proof": true for a video of videos/proof.json, which stays private and is on no page. An item
// whose video replaces none says so by a "left" with no "unlist".
//
//   upload  puts the recording of the item's run on YouTube, unlisted, then its captions and its thumbnail
//   public  makes the video public once the live site names it, takes the old recording out of public view,
//           and puts the new one in its place in the playlists that hold it
//
// A step does only what the item's "left" still names, so a second start goes on where the first one ended.
// An item starts only when all that it still needs fits the day (youtubeBudget.mjs). A call that YouTube
// refuses for its quota or for a rate ends the run at once, and is no error of the item.
//
// The repository is public, and so is each log of the workflow: a line holds a script, a step, a video's id,
// a number of units, the code of an error or a chapter that has no name in a language, and never the text of
// an answer.
//
// scripts/youtube-upload.js --queue-step runs it. ITEMS, USED, UPLOADS, STATE_FILE, GITHUB_REPOSITORY and
// GITHUB_OUTPUT come from the environment.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  assertListIsNotPublic,
  buildSnippetUpdate,
  fetchVideoSnippets,
  flipUploadedVideosPublic,
  loadConfigFromRoot,
  loadPublishList,
  obtainAccessToken,
  resolveDeclaredStatus,
  resolveDescription,
  resolveLocalizations,
  resolveQuotaProject,
  runThumbnailSync,
  setVideoSnippet,
  setVideoStatus,
  fetchVideoStatuses,
  THUMBNAIL_MAP_PATH,
  uploadCaption,
  uploadVideo,
  youtubeApi,
} from "../../youtube-upload.js";
import { MAX_ITEMS } from "../../video-request.mjs";
import { unnamedChapterLine, withStoredChapters } from "../../youtube-chapters.mjs";
import { withoutChapterLines } from "./youtubeMetadata.js";
import { fitsTheDay, STEPS, unitsOfCall, unitsOfSteps, UPLOAD_STEPS, UPLOADS_A_DAY, wholeNumber } from "./youtubeBudget.mjs";

export const PROOF_LIST_PATH = "videos/proof.json";
export const LIVE_LIST_URL = "https://submit.diyaccounting.co.uk/videos/publish.json";
const CAPTURE_WORKFLOW = ".github/workflows/video-capture.yml";
const PUBLIC_STEPS = STEPS.filter((step) => !UPLOAD_STEPS.includes(step));
const QUOTA_REASONS = ["quotaExceeded", "dailyLimitExceeded"];
const UPLOAD_LIMIT_REASON = "uploadLimitExceeded";
const RATE_REASONS = ["rateLimitExceeded", "userRateLimitExceeded", "userRequestsExceedRateLimit", "uploadRateLimitExceeded"];

/** An error that the log and the notice name by its code alone. */
export class QueueError extends Error {
  constructor(code) {
    super(code);
    this.name = "QueueError";
    this.code = code;
  }
}

const isScript = (value) => typeof value === "string" && /^[a-z0-9][a-z0-9-]{0,99}$/.test(value);
const isVideoId = (value) => typeof value === "string" && /^[A-Za-z0-9_-]{11}$/.test(value);
const isRun = (value) => /^\d{1,15}$/.test(String(value));
const orNull = (check) => (value) => value === null || check(value);

const ITEM_FIELDS = {
  script: isScript,
  run: orNull(isRun),
  videoId: orNull(isVideoId),
  replaces: orNull(isVideoId),
  left: orNull((value) => Array.isArray(value) && value.every((step) => STEPS.includes(step)) && new Set(value).size === value.length),
  proof: (value) => value === true,
};

/** The items of the input. Anything that is not an item of the shape above stops the run before its first call. */
export function parseItems(text) {
  let items;
  try {
    items = JSON.parse(text);
  } catch {
    throw new Error("items is not JSON");
  }
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS) {
    throw new Error(`items must be a JSON array of 1 to ${MAX_ITEMS} items`);
  }
  const parsed = items.map((item, index) => {
    if (item === null || typeof item !== "object" || Array.isArray(item)) throw new Error(`item ${index + 1} is not an object`);
    for (const [field, value] of Object.entries(item)) {
      if (!Object.hasOwn(ITEM_FIELDS, field)) throw new Error(`item ${index + 1} has an unknown field`);
      if (!ITEM_FIELDS[field](value)) throw new Error(`item ${index + 1} has a wrong ${field}`);
    }
    if (item.script === undefined) throw new Error(`item ${index + 1} has no script`);
    const { script, run = null, videoId = null, replaces = null, left = null, proof = false } = item;
    if (videoId === null && left !== null && !UPLOAD_STEPS.every((step) => left.includes(step)))
      throw new Error(`item ${index + 1} has steps done and no videoId`);
    return { script, run: run === null ? null : Number(run), videoId, replaces, left, proof };
  });
  if (new Set(parsed.map(({ script }) => script)).size !== parsed.length) throw new Error("items names a script twice");
  if (new Set(parsed.map(({ proof }) => proof)).size > 1) throw new Error("items mixes the proof with videos of the site");
  return parsed;
}

const codeOnly = (value) =>
  String(value)
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 60);

/**
 * fetch for the YouTube Data API that counts the units of each call and keeps the code of the last refusal.
 * The body of a refused answer is read here once, for its code, and handed on to the caller that asks for it.
 */
export function countingFetch(fetchImpl = fetch) {
  const counter = { units: 0, refusal: null };
  counter.fetch = async (url, init = {}) => {
    const response = await fetchImpl(url, init);
    const method = init.method ?? "GET";
    counter.units += unitsOfCall({ method, url: String(url), isRefused: !response.ok });
    if (response.ok) {
      counter.refusal = null;
      return response;
    }
    const body = await response.text();
    counter.refusal = refusalCode(response.status, body);
    return { ok: false, status: response.status, headers: response.headers, text: async () => body };
  };
  return counter;
}

function refusalCode(status, body) {
  try {
    const { error } = JSON.parse(body);
    return codeOnly(error.errors?.[0]?.reason ?? error.status ?? status);
  } catch {
    return `http-${status}`;
  }
}

/** Whether a description on the channel is the one of this script: each one carries its script in its links. */
export function describesScript(description, script) {
  return new RegExp(`(?:/go/|utm_campaign=)${script}(?![a-z0-9-])`).test(description ?? "");
}

const videoLinkTo = (script) => `{{video:${script}}}`;

/** The published videos whose texts give this script's address. */
export function linkedFrom(list, script) {
  return list.videos.filter((entry) => {
    const texts = [entry.description, ...Object.values(entry.localizations ?? {}).map(({ description }) => description)];
    return entry.publish === true && entry.videoId && entry.id !== script && texts.some((text) => text?.includes(videoLinkTo(script)));
  });
}

/**
 * The entry of a list with a new recording in it: where its files are, its version, and its own chapters or none.
 * The chapter lines that a text or a translation holds are times in the old recording, so they go. A translation
 * gets new ones from the entry's chapterNames, and the log names each chapter that has no name in a language.
 */
export function withRecording(entry, { run, artifact, pipelineVersion, videoId }, log) {
  const directory = `target/videos/${artifact}`;
  const recorded = {
    ...entry,
    videoId,
    pipelineVersion,
    sourceRun: run,
    sourceArtifact: artifact,
    videoFile: `${directory}/${entry.id}.mp4`,
    captionFile: `${directory}/${entry.id}.vtt`,
    chapters: undefined,
    description: withoutChapterLines(entry.description),
    ...(entry.localizations ? { localizations: withoutTranslatedChapterLines(entry.localizations) } : {}),
  };
  const { list, unnamed } = withStoredChapters({
    list: { videos: [recorded] },
    readCaptionFile: (file) => fs.readFileSync(file, "utf8"),
    readSceneScript: (id) => JSON.parse(fs.readFileSync(path.join("videos", `${id}.json`), "utf8")),
  });
  for (const chapter of unnamed) log(unnamedChapterLine(chapter));
  return list.videos[0];
}

function withoutTranslatedChapterLines(localizations) {
  return Object.fromEntries(
    Object.entries(localizations).map(([language, texts]) => [language, { ...texts, description: withoutChapterLines(texts.description) }]),
  );
}

/** The recordings of video-capture.yml, read with the GitHub CLI. A run of another workflow or branch gives none. */
export function captureRecordings({ repository, gh = (args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 26 }) }) {
  return {
    find(run, script) {
      const details = JSON.parse(gh(["api", `repos/${repository}/actions/runs/${run}`]));
      const isCaptureOfMain =
        details.path === CAPTURE_WORKFLOW && details.head_branch === "main" && details.head_repository?.full_name === repository;
      if (!isCaptureOfMain) throw new QueueError("run-is-no-recording-of-main");
      // A run that failed its checks still uploads what it recorded.
      if (details.conclusion !== "success") throw new QueueError("run-did-not-succeed");
      const { artifacts } = JSON.parse(gh(["api", `repos/${repository}/actions/runs/${run}/artifacts?per_page=100`]));
      const named = artifacts.filter(({ name }) => new RegExp(`^video-${script}-(?:ci|prod|simulator)?$`).test(name));
      if (named.length !== 1) throw new QueueError("recording-not-found");
      if (named[0].expired) throw new QueueError("recording-expired");
      return named[0].name;
    },
    /** The recording's files, its version and the moment it was made. */
    download({ run, artifact, script }) {
      const directory = path.join("target", "videos", artifact);
      if (!fs.existsSync(directory)) gh(["run", "download", String(run), "--repo", repository, "-n", artifact, "-D", directory]);
      for (const extension of ["mp4", "vtt", "manifest.json"]) {
        if (!fs.existsSync(path.join(directory, `${script}.${extension}`))) throw new QueueError(`recording-has-no-${codeOnly(extension)}`);
      }
      const { pipelineVersion, recordedAt } = JSON.parse(fs.readFileSync(path.join(directory, `${script}.manifest.json`), "utf8"));
      if (!Number.isInteger(pipelineVersion)) throw new QueueError("recording-has-no-version");
      if (Number.isNaN(Date.parse(recordedAt))) throw new QueueError("recording-has-no-date");
      return { pipelineVersion, recordedAt };
    },
  };
}

const CHANNEL_UPLOADS = "https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true";
const PLAYLIST_ITEMS = "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50";
const VIDEOS = "https://www.googleapis.com/youtube/v3/videos";

/** The calls of a run, each through the counting fetch. */
function channelOf({ accessToken, quotaProject, counter }) {
  const access = { accessToken, quotaProject, fetchImpl: counter.fetch };
  const api = youtubeApi(access);
  const headers = { "Authorization": `Bearer ${accessToken}`, "x-goog-user-project": quotaProject };
  async function read(url) {
    const response = await counter.fetch(url, { headers });
    if (!response.ok) throw new QueueError(counter.refusal);
    return response.json();
  }
  let uploads;
  let playlists;
  return {
    access,
    api,
    /** Every video of the channel, whoever may see it, with its description and the moment it was uploaded. */
    async uploads() {
      if (uploads) return uploads;
      const channel = (await read(CHANNEL_UPLOADS)).items?.[0];
      if (!channel) throw new QueueError("channel-not-found");
      const found = [];
      let pageToken;
      do {
        const page = pageToken ? `&pageToken=${pageToken}` : "";
        const data = await read(`${PLAYLIST_ITEMS}&playlistId=${channel.contentDetails.relatedPlaylists.uploads}${page}`);
        found.push(...(data.items ?? []));
        pageToken = data.nextPageToken;
      } while (pageToken);
      uploads = found.map(({ snippet }) => ({
        videoId: snippet.resourceId.videoId,
        description: snippet.description,
        uploadedAt: snippet.publishedAt,
      }));
      return uploads;
    },
    async hasCaptions(videoId) {
      const video = (await read(`${VIDEOS}?part=contentDetails&id=${videoId}`)).items?.[0];
      if (!video) throw new QueueError("video-not-on-the-channel");
      return video.contentDetails.caption === "true";
    },
    async playlists() {
      playlists ??= await api.listPlaylists();
      return playlists;
    },
  };
}

/** The upload that an earlier run made of this recording and could not name: newer than the recording, and in no list. */
export function findLostUpload(uploads, { script, recordedAt, known }) {
  return uploads.find(
    ({ videoId, description, uploadedAt }) =>
      describesScript(description, script) && !known.has(videoId) && Date.parse(uploadedAt) >= Date.parse(recordedAt),
  )?.videoId;
}

/**
 * Where a new recording goes in a playlist: at the old one's place, or else after the last video that comes
 * before it on the playlist's path.
 */
export function placeInPlaylist({ path: scripts, liveItems, list, script, replaces }) {
  const live = [...liveItems].sort((a, b) => a.snippet.position - b.snippet.position).map((item) => item.snippet.resourceId.videoId);
  if (replaces && live.includes(replaces)) return live.indexOf(replaces);
  const before = scripts.slice(0, scripts.indexOf(script));
  const idsBefore = before.map((id) => list.videos.find((entry) => entry.id === id)?.videoId).filter(Boolean);
  return Math.max(-1, ...idsBefore.map((videoId) => live.indexOf(videoId))) + 1;
}

/**
 * Does one step for each item in turn, and calls `onChange` with the state after each call that changes it.
 *
 * @returns {Promise<{step: string, used: number, items: object[], stopped: null|"reserve"|"uploads"|"quotaExceeded"|"rateLimit"}>}
 */
export async function runItems({
  step,
  items,
  used,
  uploads,
  list,
  publishList,
  thumbnails,
  playlists,
  recordings,
  accessToken,
  quotaProject,
  fetchImpl = fetch,
  sleep,
  onChange = () => {},
  log = console.log,
}) {
  const counter = countingFetch(fetchImpl);
  const channel = channelOf({ accessToken, quotaProject, counter });
  const entryOf = (script) => list.videos.find((entry) => entry.id === script);
  const imageOf = (item) => (item.proof ? entryOf(item.script).thumbnail : thumbnails[item.script]?.image);
  const playlistsOf = (item) => (item.proof ? [] : playlists.filter(({ path: scripts }) => scripts.includes(item.script)));
  const stateOf = (item) => {
    const entry = entryOf(item.script);
    const listed = entry?.videoId ?? null;
    // A list that names the item's run has its video already.
    const videoId = item.videoId ?? (item.run !== null && entry?.sourceRun === item.run ? listed : null);
    // A list with no video for the script has no old recording to take away.
    const replacesNone = step === "upload" && !item.proof && !item.replaces && listed === null;
    const wanted = (item.left ?? (step === "upload" ? STEPS : PUBLIC_STEPS)).filter((name) => !(replacesNone && name === "unlist"));
    return {
      item,
      script: item.script,
      videoId,
      replaces: item.replaces ?? (step === "upload" && !item.proof && listed !== videoId ? listed : null),
      left: STEPS.filter((name) => wanted.includes(name)),
      units: 0,
      error: null,
    };
  };
  const states = items.map(stateOf);
  let stopped = null;
  let uploadCount = uploads;
  const result = () => ({
    step,
    used: used + counter.units,
    items: states.map(({ script, videoId, replaces, left, units, error }) => ({ script, videoId, replaces, left, units, error })),
    stopped,
  });
  const recordable = () =>
    states
      .filter(({ artifact, left, error }) => artifact && !error && !UPLOAD_STEPS.some((name) => left.includes(name)))
      .map(({ item, videoId, artifact }) => ({ script: item.script, run: item.run, videoId, artifact, proof: item.proof }));
  const changed = () => onChange(result(), recordable());
  const unitsLeft = (state) =>
    unitsOfSteps(state.left, {
      hasThumbnail: Boolean(imageOf(state.item)),
      isReplacement: state.replaces !== null,
      playlists: playlistsOf(state.item).length,
      linkedFrom: state.item.proof ? 0 : linkedFrom(list, state.script).length,
    });
  const done = (state, name) => {
    state.left = state.left.filter((left) => left !== name);
    log(`${state.script}: ${name} done`);
    changed();
  };

  async function putOnYouTube(state) {
    const { item, script } = state;
    if (item.run === null) throw new QueueError("no-run");
    state.artifact = recordings.find(item.run, script);
    if (!state.left.some((name) => UPLOAD_STEPS.includes(name)) && state.videoId) return changed();
    const recording = recordings.download({ run: item.run, artifact: state.artifact, script });
    let isNew = false;
    const entry = withRecording(entryOf(script), { ...recording, run: item.run, artifact: state.artifact, videoId: state.videoId }, log);
    if (!state.videoId) {
      // A lost upload is found by the script in its links, so a video without them could go up twice.
      if (!describesScript(resolveDescription(entry, listWithRunsIds()), script))
        throw new QueueError("description-has-no-link-of-its-script");
      const known = new Set([...publishList.videos, ...list.videos].map(({ videoId }) => videoId).concat(state.replaces ?? []));
      state.videoId = findLostUpload(await channel.uploads(), { script, recordedAt: recording.recordedAt, known }) ?? null;
      if (state.videoId) log(`${script}: found on the channel as ${state.videoId}`);
    }
    if (!state.videoId) {
      if (uploadCount >= UPLOADS_A_DAY) {
        stopped = "uploads";
        return undefined;
      }
      uploadCount += 1;
      const texts = listWithRunsIds();
      state.videoId = await uploadVideo({
        entry: { ...entry, description: resolveDescription(entry, texts) },
        publicVideo: false,
        declaredStatus: resolveDeclaredStatus(list, entry),
        localizations: resolveLocalizations(entry, texts),
        ...channel.access,
      });
      isNew = true;
      log(`${script}: uploaded as ${state.videoId}`);
      changed();
    }
    if (state.left.includes("captions")) {
      // YouTube can take some seconds to list a new video, and it has no captions yet.
      if (isNew || !(await channel.hasCaptions(state.videoId))) await sendCaptions(entry, state.videoId);
      done(state, "captions");
    }
    if (state.left.includes("thumbnail")) {
      const image = imageOf(item);
      await runThumbnailSync({
        list: { videos: [{ id: script, videoId: state.videoId }] },
        map: { thumbnails: image ? { [script]: { image } } : {} },
        apply: true,
        log: () => {},
        ...channel.access,
      });
      done(state, "thumbnail");
    }
    return undefined;
  }

  // YouTube answers captionExists for a track of the same language and name alone, and the queue sends no other
  // track. A video can say for a while that it has no captions after they went up.
  async function sendCaptions(entry, videoId) {
    try {
      await uploadCaption({ entry, videoId, ...(sleep ? { sleep } : {}), ...channel.access });
    } catch (error) {
      if (counter.refusal !== "captionExists") throw error;
      counter.refusal = null;
    }
  }

  // A description that links to a video of this same run gives its new address.
  function listWithRunsIds() {
    const ids = Object.fromEntries(states.filter(({ videoId }) => videoId).map(({ script, videoId }) => [script, videoId]));
    return { ...list, videos: list.videos.map((entry) => (ids[entry.id] ? { ...entry, videoId: ids[entry.id] } : entry)) };
  }

  async function makePublic(state) {
    const { item, script, videoId, replaces } = state;
    if (!videoId || UPLOAD_STEPS.some((name) => state.left.includes(name))) throw new QueueError("not-uploaded");
    const entry = entryOf(script);
    if (entry.videoId !== videoId) throw new QueueError(item.proof ? "not-in-the-proof-list" : "not-on-the-live-site");
    if (!replaces && !item.proof && state.left.includes("unlist")) throw new QueueError("replaces-unknown");
    if (replaces && [...publishList.videos, ...list.videos].some((other) => other.videoId === replaces)) {
      throw new QueueError("replaces-a-current-recording");
    }
    if (state.left.includes("public")) {
      await flipUploadedVideosPublic({
        list: { ...list, videos: [entry] },
        accessToken,
        quotaProject,
        setVideoStatusImpl: (input) => setVideoStatus({ ...input, ...channel.access }),
        fetchVideoStatusesImpl: (input) => fetchVideoStatuses({ ...input, ...channel.access }),
        log: () => {},
      });
      done(state, "public");
    }
    if (state.left.includes("unlist")) {
      if (replaces) {
        await giveNewAddress(script, replaces);
        await unlist(replaces);
      }
      done(state, "unlist");
    }
    if (state.left.includes("playlist")) {
      for (const playlist of playlistsOf(item)) await putInPlaylist({ playlist, script, videoId, replaces });
      done(state, "playlist");
    }
  }

  async function giveNewAddress(script, replaces) {
    const linking = linkedFrom(list, script);
    if (linking.length === 0) return;
    const live = await fetchVideoSnippets({ videoIds: linking.map(({ videoId }) => videoId), ...channel.access });
    for (const listed of linking) {
      const liveSnippet = live[listed.videoId];
      if (!liveSnippet) throw new QueueError("video-not-on-the-channel");
      if (!JSON.stringify(liveSnippet).includes(`youtu.be/${replaces}`)) continue;
      const entry = { ...listed, description: resolveDescription(listed, list) };
      await setVideoSnippet({ ...buildSnippetUpdate({ entry, liveSnippet, list }), ...channel.access });
      log(`${listed.id}: its description has the new address of ${script}`);
    }
  }

  async function unlist(videoId) {
    const status = (await fetchVideoStatuses({ videoIds: [videoId], ...channel.access }))[videoId];
    if (status?.privacyStatus !== "public") return;
    await setVideoStatus({ videoId, privacyStatus: "unlisted", declaredStatus: list.status, ...channel.access });
  }

  async function putInPlaylist({ playlist, script, videoId, replaces }) {
    const live = (await channel.playlists()).find((candidate) => candidate.snippet?.title === playlist.title);
    if (!live) throw new QueueError("playlist-not-found");
    const liveItems = await channel.api.listPlaylistItems(live.id);
    const itemsOf = (id) => liveItems.filter((item) => item.snippet?.resourceId?.videoId === id);
    if (itemsOf(videoId).length === 0) {
      const position = placeInPlaylist({ path: playlist.path, liveItems, list, script, replaces });
      await channel.api.insertPlaylistItem({
        snippet: { playlistId: live.id, resourceId: { kind: "youtube#video", videoId }, position },
      });
    }
    if (replaces) for (const item of itemsOf(replaces)) await channel.api.deletePlaylistItem(item.id);
  }

  changed();
  const doStep = step === "upload" ? putOnYouTube : makePublic;
  for (const state of states) {
    // A video that is on YouTube is finished before a new one starts, so a new one leaves room for them all.
    const owed = state.videoId
      ? 0
      : states.filter((other) => other !== state && other.videoId).reduce((sum, other) => sum + unitsLeft(other), 0);
    const before = counter.units;
    counter.refusal = null;
    try {
      if (!entryOf(state.script)) throw new QueueError("script-not-in-the-list");
      if (!fitsTheDay({ used: used + before, owed, units: unitsLeft(state) })) {
        stopped = "reserve";
        break;
      }
      await doStep(state);
    } catch (error) {
      const code = counter.refusal ?? (error instanceof QueueError ? error.code : `failed-${codeOnly(error.code ?? error.name)}`);
      if (QUOTA_REASONS.includes(code)) stopped = "quotaExceeded";
      else if (code === UPLOAD_LIMIT_REASON) stopped = "uploads";
      else if (RATE_REASONS.includes(code)) stopped = "rateLimit";
      else state.error = code;
      log(`${state.script}: ${code}`);
    }
    state.units = counter.units - before;
    log(`${state.script}: ${state.units} units, left: ${state.left.join(", ") || "nothing"}`);
    changed();
    if (stopped) break;
  }
  changed();
  return result();
}

/** An access token from the stored credentials alone, masked before its first use. */
export async function storedAccessToken({ obtain = obtainAccessToken, log = console.log } = {}) {
  let accessToken;
  try {
    accessToken = await obtain({
      runConsentFlow: async () => {
        throw new QueueError("no-stored-token");
      },
    });
  } catch (error) {
    // The error of a sign-in can hold the request, and with it the client's secret.
    if (error instanceof QueueError) throw error;
    throw new QueueError(`sign-in-failed-${codeOnly(error.response?.data?.error ?? error.name)}`);
  }
  log(`::add-mask::${accessToken}`);
  return accessToken;
}

async function readLiveList(fetchImpl = fetch) {
  const response = await fetchImpl(LIVE_LIST_URL, { cache: "no-store" });
  if (!response.ok) throw new QueueError("live-list-not-read");
  return response.json();
}

/** The list that a step works from: the live site's before anything becomes public, and else the repository's own. */
export async function listFor({ step, isProof, readLive = readLiveList }) {
  if (isProof) {
    const proof = loadPublishList(PROOF_LIST_PATH);
    assertListIsNotPublic(proof, PROOF_LIST_PATH);
    return proof;
  }
  return step === "public" ? readLive() : loadPublishList();
}

function notStarted({ step, items, used, code }) {
  return {
    step,
    used,
    items: items.map(({ script, videoId, replaces, left }) => ({ script, videoId, replaces, left, units: 0, error: code })),
    stopped: null,
  };
}

export async function runQueueStep({ step, env = process.env, obtain, readLive, recordings, fetchImpl, log = console.log }) {
  const items = parseItems(env.ITEMS);
  const used = wholeNumber(env.USED, "used");
  const onChange = (result, recordable) => {
    fs.writeFileSync(env.STATE_FILE, JSON.stringify(result));
    fs.appendFileSync(env.GITHUB_OUTPUT, `recordable=${JSON.stringify(recordable)}\n`);
  };
  let list;
  let accessToken;
  try {
    list = await listFor({ step, isProof: items[0].proof, readLive });
    accessToken = await storedAccessToken({ obtain, log });
  } catch (error) {
    if (error instanceof QueueError) onChange(notStarted({ step, items, used, code: error.code }), []);
    throw error;
  }
  const result = await runItems({
    step,
    items,
    used,
    uploads: wholeNumber(env.UPLOADS, "uploads"),
    list,
    publishList: loadPublishList(),
    thumbnails: JSON.parse(fs.readFileSync(THUMBNAIL_MAP_PATH, "utf8")).thumbnails,
    playlists: loadConfigFromRoot().playlists,
    recordings: recordings ?? captureRecordings({ repository: env.GITHUB_REPOSITORY }),
    accessToken,
    quotaProject: resolveQuotaProject(),
    fetchImpl,
    onChange,
    log,
  });
  if (result.items.some(({ error }) => error)) process.exitCode = 1;
  return result;
}
