// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/youtubeQueue.test.js
//
// The steps of the queue against a made-up channel, which counts its units as YouTube does and can refuse a call.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { noticeOf } from "../../../scripts/lib/video/youtubeBudget.mjs";
import { resolveDescription, loadPublishList } from "../../../scripts/youtube-upload.js";
import {
  captureRecordings,
  countingFetch,
  describesScript,
  findLostUpload,
  listFor,
  parseItems,
  placeInPlaylist,
  runItems,
  runQueueStep,
  storedAccessToken,
  withRecording,
} from "../../../scripts/lib/video/youtubeQueue.mjs";

const RECORDED_AT = "2027-01-05T10:00:00Z";
const UPLOADED_AT = "2027-01-05T15:00:00Z";
const OLD = "oldvideo001";
const PLAYLIST = { key: "vat", title: "VAT", path: ["first", "tokens", "last"] };

function answer(body, status = 200, headers = {}) {
  return { ok: status < 400, status, headers: new Headers(headers), json: async () => body, text: async () => JSON.stringify(body) };
}

/** A channel with the old recordings on it. `refuse` answers an error for a call, or nothing. */
function makeChannel({ refuse = () => null } = {}) {
  const channel = {
    videos: {},
    items: [],
    calls: [],
    thumbnails: [],
    refuse,
    add(id, { description = "", privacyStatus = "public", caption = "true", uploadedAt = "2026-01-01T00:00:00Z", localizations } = {}) {
      this.videos[id] = { description, privacyStatus, caption, uploadedAt, localizations };
    },
  };
  let resource;
  const page = (items) => answer({ items });
  channel.fetch = async (address, { method = "GET", body } = {}) => {
    const url = new URL(address);
    const name = `${method} ${url.pathname.replace(/^(\/upload)?\/youtube\/v3\//, (whole, upload) => (upload ? "upload/" : ""))}`;
    channel.calls.push(name);
    const error = channel.refuse({ name, url, body, channel });
    if (error) return answer({ error: { errors: [{ reason: error.reason }], message: "a secret text" } }, error.status);
    const ids = url.searchParams.get("id")?.split(",") ?? [];
    const found = ids.filter((id) => channel.videos[id]);
    switch (name) {
      case "POST upload/videos":
        resource = JSON.parse(body);
        channel.parts = url.searchParams.get("part");
        return answer({}, 200, { location: `${url.origin}/upload/youtube/v3/videos?upload_id=1` });
      case "PUT upload/videos": {
        const id = `newvideo${String(Object.keys(channel.videos).length).padStart(3, "0")}`;
        channel.add(id, {
          ...resource.snippet,
          ...resource.status,
          caption: "false",
          uploadedAt: UPLOADED_AT,
          localizations: resource.localizations,
        });
        channel.lastResource = resource;
        return answer({ id });
      }
      case "POST upload/captions":
        channel.videos[/"videoId":"([^"]+)"/.exec(body.toString())[1]].caption = "true";
        return answer({ id: "caption" });
      case "POST upload/thumbnails/set":
        channel.thumbnails.push(url.searchParams.get("videoId"));
        return answer({});
      case "GET channels":
        return page([{ contentDetails: { relatedPlaylists: { uploads: "UPLOADS" } } }]);
      case "GET playlistItems":
        if (url.searchParams.get("playlistId") !== "UPLOADS") {
          return page(
            channel.items.map((videoId, position) => ({ id: `item-${videoId}`, snippet: { position, resourceId: { videoId } } })),
          );
        }
        return page(
          Object.entries(channel.videos).map(([videoId, video]) => ({
            snippet: { resourceId: { videoId }, description: video.description, publishedAt: video.uploadedAt },
          })),
        );
      case "GET playlists":
        return page([{ id: "PL", snippet: { title: PLAYLIST.title } }]);
      case "POST playlistItems": {
        const { resourceId, position } = JSON.parse(body).snippet;
        channel.items.splice(position, 0, resourceId.videoId);
        return answer({});
      }
      case "DELETE playlistItems":
        channel.items = channel.items.filter((id) => `item-${id}` !== ids[0]);
        return answer(null, 200);
      case "GET videos":
        return page(
          found.map((id) => ({
            id,
            status: { privacyStatus: channel.videos[id].privacyStatus },
            contentDetails: { caption: channel.videos[id].caption },
            snippet: { categoryId: "27", description: channel.videos[id].description },
          })),
        );
      case "PUT videos": {
        const update = JSON.parse(body);
        Object.assign(channel.videos[update.id], update.status ?? {}, update.snippet ?? {});
        return answer({ status: update.status, snippet: update.snippet });
      }
      default:
        throw new Error(`the made-up channel has no ${name}`);
    }
  };
  return channel;
}

const entry = (id, videoId, more = {}) => ({
  id,
  publish: true,
  videoId,
  title: `The ${id} video`,
  description: `Do this now: https://submit.diyaccounting.co.uk/go/${id}`,
  tags: ["VAT"],
  categoryId: "27",
  localizations: { no: { title: "Tittel", description: "Se https://submit.diyaccounting.co.uk/" } },
  ...more,
});

describe("the steps of the queue", () => {
  const home = process.cwd();
  let directory;
  let list;
  let channel;

  beforeAll(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "youtube-queue-"));
    process.chdir(directory);
    fs.mkdirSync("videos");
    fs.writeFileSync("image.jpg", "image");
    for (const script of ["tokens", "bundles", "tour"]) {
      fs.mkdirSync(`target/videos/video-${script}-simulator`, { recursive: true });
      fs.writeFileSync(`target/videos/video-${script}-simulator/${script}.mp4`, "video");
      fs.writeFileSync(`target/videos/video-${script}-simulator/${script}.vtt`, "WEBVTT\n");
      fs.writeFileSync(`videos/${script}.json`, JSON.stringify({ scenes: [] }));
    }
  });
  afterAll(() => {
    process.chdir(home);
    fs.rmSync(directory, { recursive: true, force: true });
  });
  beforeEach(() => {
    list = {
      status: { embeddable: true, license: "youtube" },
      videos: [entry("first", "firstvideo1"), entry("tokens", OLD), entry("bundles", "oldvideo002"), entry("tour", "oldvideo003")],
    };
    channel = makeChannel();
    for (const { videoId, description } of list.videos) channel.add(videoId, { description });
    channel.items = ["firstvideo1", OLD];
  });

  const recordings = {
    find: (run, script) => `video-${script}-simulator`,
    download: () => ({ pipelineVersion: 13, recordedAt: RECORDED_AT }),
  };
  const fresh = (script, more = {}) => ({ script, run: 7, videoId: null, replaces: null, left: null, proof: false, ...more });
  const run = (step, items, more = {}) =>
    runItems({
      step,
      items,
      used: 0,
      uploads: 0,
      list,
      publishList: list,
      thumbnails: { tokens: { image: "image.jpg" }, bundles: { image: "image.jpg" }, tour: { image: "image.jpg" } },
      playlists: [PLAYLIST],
      recordings,
      accessToken: "token",
      quotaProject: "project",
      fetchImpl: channel.fetch,
      sleep: async () => {},
      log: () => {},
      ...more,
    });
  const again = ({ items }) => items.map(({ script, videoId, replaces, left }) => fresh(script, { videoId, replaces, left }));
  const uploadsOf = () => channel.calls.filter((name) => name === "POST upload/videos").length;
  const siteNames = (videoId) => ({ ...list, videos: list.videos.map((video) => (video.id === "tokens" ? { ...video, videoId } : video)) });

  test("upload puts the recording on YouTube unlisted, with its translations, captions and thumbnail", async () => {
    const result = await run("upload", [fresh("tokens")]);
    const [item] = result.items;
    expect(item).toMatchObject({ script: "tokens", replaces: OLD, left: ["public", "unlist", "playlist"], error: null });
    expect(result.stopped).toBeNull();
    expect(channel.videos[item.videoId]).toMatchObject({ privacyStatus: "unlisted", caption: "true" });
    expect(channel.parts).toBe("snippet,status,localizations");
    expect(channel.lastResource.snippet.defaultLanguage).toBe("en-GB");
    expect(channel.lastResource.localizations.no.description).toContain("utm_campaign=tokens");
    expect(channel.thumbnails).toEqual([item.videoId]);
    expect(channel.videos[OLD].privacyStatus).toBe("public");
    // 400 and 50, and the two pages that look for an upload with no name.
    expect(item.units).toBe(452);
    expect(result.used).toBe(452);
  });

  test("public makes it public, the old one unlisted, and gives it the old one's place", async () => {
    const [item] = (await run("upload", [fresh("tokens")])).items;
    channel.items = ["firstvideo1", OLD, "lastvideo01"];
    const live = siteNames(item.videoId);
    const result = await run("public", again({ items: [item] }), { list: live, publishList: live });
    expect(result.items[0]).toMatchObject({ left: [], error: null });
    expect(channel.videos[item.videoId].privacyStatus).toBe("public");
    expect(channel.videos[OLD].privacyStatus).toBe("unlisted");
    expect(channel.items).toEqual(["firstvideo1", item.videoId, "lastvideo01"]);
    expect(result.items[0].units).toBeLessThan(210);
  });

  test("public waits for the live site, and never takes away a recording that the site shows", async () => {
    const [item] = (await run("upload", [fresh("tokens")])).items;
    const early = await run("public", again({ items: [item] }));
    expect(early.items[0]).toMatchObject({ error: "not-on-the-live-site", left: ["public", "unlist", "playlist"], units: 0 });
    const live = siteNames(item.videoId);
    const wrong = await run("public", [fresh("tokens", { videoId: item.videoId, replaces: "firstvideo1" })], {
      list: live,
      publishList: live,
    });
    expect(wrong.items[0].error).toBe("replaces-a-current-recording");
    expect(channel.videos[item.videoId].privacyStatus).toBe("unlisted");
  });

  test("public gives the new address to each description that links to the old recording", async () => {
    list.videos.push(entry("links", "linkvideo01", { description: "See {{video:tokens}}", localizations: undefined }));
    channel.add("linkvideo01", { description: `See https://youtu.be/${OLD}` });
    const [item] = (await run("upload", [fresh("tokens")])).items;
    const live = siteNames(item.videoId);
    await run("public", again({ items: [item] }), { list: live, publishList: live });
    expect(channel.videos.linkvideo01.description).toContain(`https://youtu.be/${item.videoId}`);
    channel.calls.length = 0;
    await run("public", [fresh("tokens", { videoId: item.videoId, replaces: OLD, left: ["unlist"] })], { list: live, publishList: live });
    expect(channel.calls.filter((name) => name.startsWith("PUT"))).toEqual([]);
  });

  test("public stops before it starts when the old recording is not known, and says so", async () => {
    const [item] = (await run("upload", [fresh("tokens")])).items;
    const live = { ...list, videos: siteNames(item.videoId).videos.map((video) => ({ ...video, sourceRun: 7 })) };
    const lists = { list: live, publishList: live };
    const uploadedAgain = await run("upload", [fresh("tokens")], lists);
    channel.calls.length = 0;
    for (const unknown of [...again(uploadedAgain), fresh("tokens"), fresh("tokens", { videoId: item.videoId })]) {
      const result = await run("public", [unknown], lists);
      expect(result.items[0]).toMatchObject({ error: "replaces-unknown", left: ["public", "unlist", "playlist"] });
    }
    expect(channel.calls).toEqual([]);
    const known = await run("public", [fresh("tokens", { replaces: OLD })], lists);
    expect(known.items[0]).toMatchObject({ left: [], error: null });
    expect(channel.videos[OLD].privacyStatus).toBe("unlisted");
    expect(channel.items).toEqual(["firstvideo1", item.videoId]);
  });

  test("a video that replaces none goes the whole way by its notices, also after a stop", async () => {
    list.videos[1].videoId = null;
    channel.items = ["firstvideo1"];
    channel.refuse = ({ name }) => (name === "POST upload/videos" ? quota : null);
    const stopped = await run("upload", [fresh("tokens")]);
    expect(stopped.items[0].left).toEqual(["captions", "thumbnail", "public", "playlist"]);
    expect(parseItems(JSON.stringify(stopped.items.map(({ units, error, ...item }) => ({ ...item, run: 7 }))))).toHaveLength(1);
    channel.refuse = () => null;
    const [item] = (await run("upload", again(stopped))).items;
    expect(item).toMatchObject({ replaces: null, left: ["public", "playlist"] });
    const live = siteNames(item.videoId);
    const result = await run("public", again({ items: [item] }), { list: live, publishList: live });
    expect(result.items[0]).toMatchObject({ left: [], error: null });
    expect(channel.videos[item.videoId].privacyStatus).toBe("public");
    expect(channel.items).toEqual(["firstvideo1", item.videoId]);
  });

  test("a new recording goes up with no chapter line of the old one, in any language", async () => {
    const lines = "\n\n00:00 Home\n00:28 About\n00:49 Guide";
    list.videos[1].description += lines;
    list.videos[1].chapters = [0, 28, 49].map((startSeconds) => ({ startSeconds, label: "Old" }));
    list.videos[1].localizations.no.description += lines;
    await run("upload", [fresh("tokens")]);
    const texts = [channel.lastResource.snippet.description, channel.lastResource.localizations.no.description];
    for (const text of texts) expect(text).not.toMatch(/\d\d:\d\d/);
    expect(texts[0]).toBe("Do this now: https://submit.diyaccounting.co.uk/go/tokens");
  });

  describe("of a recording with chapters", () => {
    const files = { vtt: "target/videos/video-tokens-simulator/tokens.vtt", script: "videos/tokens.json" };
    const labels = ["Home", "About", "Guide"];
    beforeEach(() => {
      const cue = (label, at) => `00:${at}.000 --> 00:${at + 14}.000\nThis is ${label}\n`;
      fs.writeFileSync(files.vtt, `WEBVTT\n\n${labels.map((label, index) => cue(label, 10 + index * 15)).join("\n")}`);
      const scenes = labels.map((label) => ({ id: label, chapter: label, steps: [{ action: "caption", text: `This is ${label}` }] }));
      fs.writeFileSync(files.script, JSON.stringify({ scenes }));
      list.videos[1].localizations.no.description += "\n\n00:00 Gammel\n00:28 Eldre\n00:49 Eldst";
      list.videos[1].chapterNames = { Home: { no: "Hjem" }, About: { no: "Om oss" }, Guide: { no: "Veiledning" } };
    });
    afterEach(() => {
      fs.writeFileSync(files.vtt, "WEBVTT\n");
      fs.writeFileSync(files.script, JSON.stringify({ scenes: [] }));
    });

    test("a translation goes up with its own chapter names at the new times", async () => {
      await run("upload", [fresh("tokens")]);
      expect(channel.lastResource.snippet.description).toMatch(/\n\n00:00 Home\n00:25 About\n00:40 Guide$/);
      expect(channel.lastResource.localizations.no.description).toMatch(/[^\n]\n\n00:00 Hjem\n00:25 Om oss\n00:40 Veiledning$/);
    });

    test("a translation that lacks a chapter's name goes up without chapter lines, and the log names all three", async () => {
      delete list.videos[1].chapterNames.About;
      const log = vi.fn();
      const [item] = (await run("upload", [fresh("tokens")], { log })).items;
      expect(item.error).toBeNull();
      expect(channel.lastResource.snippet.description).toContain("00:25 About");
      expect(channel.lastResource.localizations.no.description).not.toMatch(/\d\d:\d\d/);
      expect(log).toHaveBeenCalledWith('tokens: no chapter lines in no, because chapterNames lacks "About" in no');
    });

    test("a translation over YouTube's length stops the video before its upload", async () => {
      list.videos[1].localizations.no.description = "a".repeat(5001);
      const [item] = (await run("upload", [fresh("tokens")])).items;
      expect(item).toMatchObject({ videoId: null, error: "failed-translation-too-long" });
      expect(uploadsOf()).toBe(0);
    });
  });

  const quota = { reason: "quotaExceeded", status: 403 };

  test.each([
    ["POST upload/videos", null, ["captions", "thumbnail", "public", "unlist", "playlist"]],
    ["POST upload/captions", "newvideo004", ["captions", "thumbnail", "public", "unlist", "playlist"]],
    ["POST upload/thumbnails/set", "newvideo004", ["thumbnail", "public", "unlist", "playlist"]],
  ])("a quota refusal of %s ends the run with what is left, and a second start goes on there", async (name, videoId, left) => {
    channel.refuse = (call) => (call.name === name ? quota : null);
    const first = await run("upload", [fresh("tokens"), fresh("bundles")]);
    expect(first.stopped).toBe("quotaExceeded");
    expect(first.items[0]).toMatchObject({ videoId, left, error: null });
    expect(first.items[1]).toMatchObject({ videoId: null, units: 0, error: null });
    channel.refuse = () => null;
    const second = await run("upload", again(first));
    expect(second.stopped).toBeNull();
    expect(second.items.map((item) => item.left)).toEqual([
      ["public", "unlist", "playlist"],
      ["public", "unlist", "playlist"],
    ]);
    expect(Object.keys(channel.videos).filter((id) => id.startsWith("newvideo"))).toHaveLength(2);
  });

  test.each([
    [
      "public",
      ({ name, body, channel: { videos } }) => name === "PUT videos" && body.includes('"public"') && videos[OLD].privacyStatus === "public",
    ],
    ["unlist", ({ name, body }) => name === "PUT videos" && body.includes('"unlisted"')],
    ["playlist", ({ name }) => name === "DELETE playlistItems"],
  ])("a quota refusal in the step %s leaves it and those after it, and a second start ends them", async (step, matches) => {
    const [item] = (await run("upload", [fresh("tokens")])).items;
    const live = siteNames(item.videoId);
    channel.refuse = (call) => (matches(call) ? quota : null);
    const first = await run("public", again({ items: [item] }), { list: live, publishList: live });
    expect(first.stopped).toBe("quotaExceeded");
    expect(first.items[0].left[0]).toBe(step);
    channel.refuse = () => null;
    const second = await run("public", again(first), { list: live, publishList: live });
    expect(second.items[0].left).toEqual([]);
    expect(channel.items).toEqual(["firstvideo1", item.videoId]);
  });

  test("a video whose id was lost with its runner is found on the channel, so it goes up once", async () => {
    await run("upload", [fresh("tokens")]);
    const second = await run("upload", [fresh("tokens")]);
    expect(uploadsOf()).toBe(1);
    expect(second.items[0]).toMatchObject({ videoId: "newvideo004", left: ["public", "unlist", "playlist"] });
    expect(channel.calls.filter((name) => name === "POST upload/captions")).toHaveLength(1);
  });

  test("a recording that the list already names is not uploaded again when its item has lost the id", async () => {
    const [{ videoId }] = (await run("upload", [fresh("tokens")])).items;
    const merged = { ...list, videos: list.videos.map((video) => (video.id === "tokens" ? { ...video, videoId, sourceRun: 7 } : video)) };
    const second = await run("upload", [fresh("tokens")], { list: merged, publishList: merged });
    expect(uploadsOf()).toBe(1);
    expect(second.items[0]).toMatchObject({ videoId, replaces: null, left: ["public", "unlist", "playlist"], error: null });
    await run("upload", [fresh("tokens", { run: 8 })], { list: merged, publishList: merged });
    expect(uploadsOf()).toBe(2);
  });

  test("captions that are there while the video says it has none are done", async () => {
    channel.add("newvideo004", { description: list.videos[1].description, caption: "false" });
    channel.refuse = ({ name }) => (name === "POST upload/captions" ? { reason: "captionExists", status: 409 } : null);
    const [item] = (await run("upload", [fresh("tokens", { videoId: "newvideo004", replaces: OLD })])).items;
    expect(item).toMatchObject({ left: ["public", "unlist", "playlist"], error: null });
    channel.refuse = ({ name }) => (name === "POST upload/captions" ? { reason: "contentRequired", status: 400 } : null);
    const [other] = (await run("upload", [fresh("tokens", { videoId: "newvideo004", replaces: OLD })])).items;
    expect(other).toMatchObject({ error: "contentRequired", left: ["captions", "thumbnail", "public", "unlist", "playlist"] });
  });

  test.each([
    ["uploadRateLimitExceeded", 429],
    ["rateLimitExceeded", 403],
  ])("a refusal for a rate, %s, ends the run and is no error of its item", async (reason, status) => {
    channel.refuse = ({ name }) => (name === "POST upload/thumbnails/set" ? { reason, status } : null);
    const result = await run("upload", [fresh("tokens"), fresh("bundles")]);
    expect(result.stopped).toBe("rateLimit");
    expect(result.items.map(({ error }) => error)).toEqual([null, null]);
    expect(result.items[0].left).toEqual(["thumbnail", "public", "unlist", "playlist"]);
    expect(uploadsOf()).toBe(1);
  });

  test("an earlier recording of the script that no list names is not taken for the lost one", async () => {
    channel.add("oldvideo000", { description: list.videos[1].description, privacyStatus: "unlisted" });
    await run("upload", [fresh("tokens")]);
    expect(uploadsOf()).toBe(1);
  });

  test("an item starts only when all it needs fits with the reserve", async () => {
    const refused = await run("upload", [fresh("tokens")], { used: 9500 });
    expect(refused).toMatchObject({ stopped: "reserve", used: 9500 });
    expect(channel.calls).toEqual([]);
    expect((await run("upload", [fresh("tokens"), fresh("bundles")], { used: 7900 })).stopped).toBe("reserve");
    expect(uploadsOf()).toBe(1);
  });

  test("a new video leaves room for the steps of those that are uploaded", async () => {
    const waiting = fresh("bundles", { videoId: "oldvideo002", replaces: "oldvideo009", left: ["thumbnail", "public", "unlist"] });
    const result = await run("upload", [fresh("tokens"), waiting], { used: 8300 });
    expect(result.stopped).toBe("reserve");
    expect(uploadsOf()).toBe(0);
  });

  test("a day has 90 uploads", async () => {
    const result = await run("upload", [fresh("tokens"), fresh("bundles")], { uploads: 89 });
    expect(result.stopped).toBe("uploads");
    expect(result.items.map(({ videoId }) => Boolean(videoId))).toEqual([true, false]);
  });

  test("a video whose description has no link of its own is refused, because a lost upload of it could not be found", async () => {
    list.videos[1].description = "No link";
    list.videos[1].localizations = undefined;
    expect((await run("upload", [fresh("tokens")])).items[0].error).toBe("description-has-no-link-of-its-script");
    expect(channel.calls).toEqual([]);
  });

  test("another error stays with its item as a code, and the next item goes on", async () => {
    const log = vi.fn();
    channel.refuse = ({ name, body }) =>
      name === "POST upload/videos" && body.includes("The tokens video") ? { reason: "invalidTitle", status: 400 } : null;
    const result = await run("upload", [fresh("tokens"), fresh("bundles"), fresh("unknown")], { log });
    expect(result.items.map(({ error }) => error)).toEqual(["invalidTitle", null, "script-not-in-the-list"]);
    expect(result.stopped).toBeNull();
    expect(log.mock.calls.flat().join("\n")).not.toContain("a secret text");
  });

  test("a caption that YouTube is not ready for is sent again", async () => {
    let refusals = 0;
    channel.refuse = ({ name }) =>
      name === "POST upload/captions" && (refusals += 1) < 3 ? { reason: "videoNotFound", status: 404 } : null;
    expect((await run("upload", [fresh("tokens")])).items[0]).toMatchObject({ error: null, left: ["public", "unlist", "playlist"] });
  });

  test("only an item whose upload is finished goes on the day's branch", async () => {
    const states = [];
    channel.refuse = ({ name }) => (name === "POST upload/thumbnails/set" && channel.thumbnails.length === 1 ? quota : null);
    await run("upload", [fresh("tokens"), fresh("bundles")], { onChange: (result, recordable) => states.push(recordable) });
    expect(states.at(-1)).toEqual([{ script: "tokens", run: 7, videoId: "newvideo004", artifact: "video-tokens-simulator", proof: false }]);
  });

  test("the proof stays private, on no playlist, and the step public writes private", async () => {
    const proof = {
      status: { privacyStatus: "private" },
      videos: [entry("tokens", null, { thumbnail: "image.jpg", localizations: undefined })],
    };
    const [item] = (await run("upload", [fresh("tokens", { proof: true })], { list: proof })).items;
    expect(channel.videos[item.videoId].privacyStatus).toBe("private");
    expect(item.replaces).toBeNull();
    expect(channel.thumbnails).toEqual([item.videoId]);
    proof.videos[0].videoId = item.videoId;
    channel.calls.length = 0;
    const result = await run("public", [fresh("tokens", { videoId: item.videoId, proof: true })], { list: proof });
    expect(result.items[0]).toMatchObject({ left: [], error: null });
    expect(channel.calls).toEqual(["GET videos", "PUT videos"]);
    expect(channel.videos[item.videoId].privacyStatus).toBe("private");
  });
});

describe("the items of the input", () => {
  const item = { script: "tokens", run: 1, videoId: null, replaces: null, left: null };

  test("of a full run fit on a line of 4,096 characters", () => {
    const full = Array.from({ length: 20 }, (_, index) => ({ ...item, script: `file-company-tax-return-long-period-${index}` }));
    expect(parseItems(JSON.stringify(full))).toHaveLength(20);
    const left = ["captions", "thumbnail", "public", "unlist", "playlist"];
    const items = full.map(({ script }) => ({ script, videoId: "newvideo001", replaces: OLD, left, units: 1000, error: null }));
    expect(noticeOf({ step: "upload", used: 10000, items, stopped: "quotaExceeded" }).length).toBeLessThan(4096);
  });

  test("take a run as a number or as its digits", () => {
    expect(parseItems(JSON.stringify([item]))).toEqual([{ ...item, proof: false }]);
    expect(parseItems(JSON.stringify([{ ...item, run: "12" }]))[0].run).toBe(12);
  });

  test.each([
    ["no JSON", "tokens", /not JSON/],
    ["no item", "[]", /1 to 20/],
    ["an object", "{}", /1 to 20/],
    ["one item too many", JSON.stringify(Array.from({ length: 21 }, (_, index) => ({ ...item, script: `s${index}` }))), /1 to 20/],
    ["a path as its script", JSON.stringify([{ ...item, script: "../tokens" }]), /wrong script/],
    ["a command as its run", JSON.stringify([{ ...item, run: "1; ls" }]), /wrong run/],
    ["a wrong video id", JSON.stringify([{ ...item, videoId: "short" }]), /wrong videoId/],
    ["an unknown step", JSON.stringify([{ ...item, left: ["delete"] }]), /wrong left/],
    ["an unknown field", JSON.stringify([{ ...item, title: "x" }]), /unknown field/],
    ["a script twice", JSON.stringify([item, item]), /twice/],
    ["the proof beside a video of the site", JSON.stringify([item, { ...item, script: "timer-check", proof: true }]), /mixes/],
    ["steps done with no video", JSON.stringify([{ ...item, left: ["public"] }]), /no videoId/],
  ])("are refused with %s", (name, text, message) => expect(() => parseItems(text)).toThrow(message));
});

describe("a description on the channel", () => {
  test("names its own script and no other", () => {
    const list = loadPublishList();
    const texts = list.videos.map((video) => [video.id, resolveDescription(video, list)]);
    const named = (id) => texts.filter(([, text]) => describesScript(text, id)).map(([script]) => script);
    const wrong = list.videos.map(({ id }) => id).filter((id) => named(id).some((script) => script !== id));
    expect(wrong).toEqual([]);
    expect(named("vat-from-excel-company")).toEqual(["vat-from-excel-company"]);
  });

  test("is the lost upload's only when it is newer than the recording", () => {
    const description = "https://submit.diyaccounting.co.uk/go/tour";
    const uploads = [
      { videoId: "older", description, uploadedAt: "2027-01-04T00:00:00Z" },
      { videoId: "listed", description, uploadedAt: UPLOADED_AT },
      { videoId: "lost", description, uploadedAt: UPLOADED_AT },
    ];
    expect(findLostUpload(uploads, { script: "tour", recordedAt: RECORDED_AT, known: new Set(["listed"]) })).toBe("lost");
    expect(findLostUpload(uploads.slice(0, 1), { script: "tour", recordedAt: RECORDED_AT, known: new Set() })).toBeUndefined();
  });
});

test("a video with no old recording goes after the ones before it on its path", () => {
  const liveItems = ["b", "a", "z"].map((videoId, position) => ({ snippet: { position, resourceId: { videoId } } }));
  const list = { videos: [entry("one", "a"), entry("two", "b"), entry("three", null)] };
  const place = (script) => placeInPlaylist({ path: ["one", "two", "three"], liveItems, list, script, replaces: null });
  expect(place("three")).toBe(2);
  expect(place("one")).toBe(0);
});

describe("the recording of a run", () => {
  const details = {
    path: ".github/workflows/video-capture.yml",
    head_branch: "main",
    head_repository: { full_name: "o/r" },
    conclusion: "success",
  };
  const find = (run, ...artifacts) =>
    captureRecordings({
      repository: "o/r",
      gh: (args) => JSON.stringify(args[1].includes("/artifacts") ? { artifacts } : { ...details, ...run }),
    }).find(7, "view-return");

  test("is the artifact of its script and environment", () => {
    const review = { name: "video-review-view-return" };
    expect(find({}, { name: "video-view-return-ci" }, { name: "video-view-return-book-ci" }, review)).toBe("video-view-return-ci");
    expect(() => find({}, review)).toThrow("recording-not-found");
    expect(() => find({}, { name: "video-view-return-ci", expired: true })).toThrow("recording-expired");
  });

  test.each([
    ["another workflow", { path: ".github/workflows/test.yml" }],
    ["another branch", { head_branch: "claude/x" }],
    ["a fork", { head_repository: { full_name: "x/r" } }],
  ])("is not taken from %s", (name, run) => {
    expect(() => find(run, { name: "video-view-return-ci" })).toThrow("run-is-no-recording-of-main");
  });
});

test.each(["failure", "cancelled", null])("a recording is not taken from a run whose conclusion is %s", (conclusion) => {
  const run = { path: ".github/workflows/video-capture.yml", head_branch: "main", head_repository: { full_name: "o/r" }, conclusion };
  const gh = (args) => JSON.stringify(args[1].includes("/artifacts") ? { artifacts: [{ name: "video-tour-ci" }] } : run);
  expect(() => captureRecordings({ repository: "o/r", gh }).find(7, "tour")).toThrow("run-did-not-succeed");
});

test("a recording with fewer than three chapters has none, and not the old recording's", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "youtube-queue-chapters-"));
  const home = process.cwd();
  process.chdir(directory);
  try {
    fs.mkdirSync("target/videos/video-tour-ci", { recursive: true });
    fs.mkdirSync("videos");
    fs.writeFileSync("target/videos/video-tour-ci/tour.vtt", "WEBVTT\n");
    fs.writeFileSync("videos/tour.json", JSON.stringify({ scenes: [] }));
    const typed = "About.\n\n00:00 Home\n00:28 About";
    const old = entry("tour", OLD, {
      chapters: [{ startSeconds: 0, label: "Old" }],
      description: typed,
      localizations: { no: { title: "Tittel", description: typed } },
    });
    const recorded = withRecording(old, { run: 8, artifact: "video-tour-ci", pipelineVersion: 13, videoId: "newvideo001" }, () => {});
    expect(JSON.parse(JSON.stringify(recorded))).not.toHaveProperty("chapters");
    expect(recorded.description).toBe("About.");
    expect(recorded.localizations).toEqual({ no: { title: "Tittel", description: "About." } });
    expect(resolveDescription(old, { videos: [old] })).toContain("00:00 Old");
    expect(resolveDescription({ ...old, chapters: undefined }, { videos: [old] })).toBe(typed);
  } finally {
    process.chdir(home);
    fs.rmSync(directory, { recursive: true });
  }
});

describe("the access token", () => {
  test("is masked before its first use", async () => {
    const log = vi.fn();
    expect(await storedAccessToken({ obtain: async () => "ya29.token", log })).toBe("ya29.token");
    expect(log.mock.calls).toEqual([["::add-mask::ya29.token"]]);
  });

  test("is not asked of a person when none is stored", async () => {
    await expect(storedAccessToken({ obtain: ({ runConsentFlow }) => runConsentFlow() })).rejects.toThrow(/^no-stored-token$/);
  });

  test("gives the code of a refused sign-in and no text of it", async () => {
    const refused = Object.assign(new Error("client_secret=abc"), { response: { data: { error: "invalid_grant" } } });
    await expect(
      storedAccessToken({
        obtain: async () => {
          throw refused;
        },
      }),
    ).rejects.toThrow(/^sign-in-failed-invalid_grant$/);
  });
});

describe("the state of a run", () => {
  test("is written with a code for each item when the sign-in fails", async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "youtube-queue-state-"));
    const env = {
      ITEMS: JSON.stringify([{ script: "tour", run: 1, videoId: null, replaces: null, left: null }]),
      USED: "700",
      UPLOADS: "0",
      STATE_FILE: path.join(directory, "state.json"),
      GITHUB_OUTPUT: path.join(directory, "output"),
    };
    const obtain = async () => {
      throw Object.assign(new Error("body"), { name: "AccessDeniedException" });
    };
    await expect(runQueueStep({ step: "upload", env, obtain, log: () => {} })).rejects.toThrow("sign-in-failed-AccessDeniedException");
    expect(JSON.parse(fs.readFileSync(env.STATE_FILE, "utf8"))).toEqual({
      step: "upload",
      used: 700,
      items: [{ script: "tour", videoId: null, replaces: null, left: null, units: 0, error: "sign-in-failed-AccessDeniedException" }],
      stopped: null,
    });
    expect(fs.readFileSync(env.GITHUB_OUTPUT, "utf8")).toBe("recordable=[]\n");
    fs.rmSync(directory, { recursive: true });
  });
});

test("a step before anything is public works from the live list, and the proof from its own", async () => {
  const live = { videos: [] };
  const readLive = async () => live;
  expect(await listFor({ step: "public", isProof: false, readLive })).toBe(live);
  expect((await listFor({ step: "upload", isProof: false, readLive })).videos.length).toBeGreaterThan(50);
  const proof = await listFor({ step: "public", isProof: true, readLive });
  expect(proof.videos.map(({ id }) => id)).toEqual(["timer-check"]);
  expect(proof.status.privacyStatus).toBe("private");
  expect(fs.existsSync(proof.videos[0].thumbnail)).toBe(true);
});

test("the counting fetch forgets a refusal once a call is answered", async () => {
  const answers = [answer({ error: { errors: [{ reason: "quota<b>" }] } }, 403), answer({})];
  const counter = countingFetch(async () => answers.shift());
  await counter.fetch("https://www.googleapis.com/youtube/v3/videos");
  expect(counter.refusal).toBe("quotab");
  await counter.fetch("https://www.googleapis.com/youtube/v3/videos");
  expect(counter).toMatchObject({ refusal: null, units: 2 });
});
