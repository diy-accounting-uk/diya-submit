// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/scripts/pluginDirectorySweep.test.js

import { describe, expect, it } from "vitest";
import { marketplaceRecords, statedCount, sweepTerms, toCsv } from "../../../scripts/plugin-directory-sweep.mjs";

// Records as the page holds them, with the fields that the sweep does not read cut to a few.
const SUPERPOWERS = {
  _id: "directoryPlugin.6ba53849-2ee0-4cf0-957e-31c122ea1dd1",
  title: "Superpowers",
  slug: "superpowers",
  subheading: "Core skills library for Claude Code: TDD, debugging, collaboration patterns, and proven techniques",
  worksWith: [{ value: "claude-code", label: "Claude Code" }],
  installs: 1009371,
  madeBy: null,
  _type: "directoryPlugin",
  rank: 10,
  trendingRank: 2305,
};
const FIGMA = {
  _id: "wf.69729c6ec2e32b6ea3c82d45",
  title: "Figma",
  slug: "figma",
  subheading: "Figma integration: access design files, extract components, read tokens, translate to code. Bridge design-development gap.",
  madeBy: "Figma",
  _type: "plugin",
  categories: null,
  rank: null,
};
const GOOGLE_DRIVE = {
  _id: "wf.699d18f8c21222a208e0364c",
  title: "Google Drive",
  slug: "google-drive",
  oneLiner: "Search, read, and upload files instantly",
  authorUrl: "https://cloud.google.com/",
  author: "Google",
  type: "remote",
  rank: 1,
};
const JAZ = {
  _id: "connector.ant.dir.gh.teamtinvio.jaz-ai",
  title: "Jaz Accounting",
  slug: "jaz-accounting",
  oneLiner: "Fastest way to manage money",
  author: "Jaz",
  type: "local",
  rank: 1900,
};
const OURS = {
  _id: "directoryPlugin.00000000-0000-4000-8000-000000000000",
  title: "DIY Accounting Submit",
  slug: "diy-accounting-submit",
  subheading: "Work out a VAT return, {box} by box",
  madeBy: "DIY Accounting Limited",
  _type: "directoryPlugin",
  rank: 2100,
};

// The marketplace serves its data as strings pushed to self.__next_f, cut at arbitrary points.
function pageOf({ plugins, connectors, stated = "" }) {
  const stream = `25:["$","main",null,{"connectors":${JSON.stringify(connectors)},"plugins":${JSON.stringify(plugins)}}]\n`;
  const cut = Math.floor(stream.length / 2);
  const chunks = [stream.slice(0, cut), stream.slice(cut)].map(
    (part) => `<script>self.__next_f.push(${JSON.stringify([1, part])})</script>`,
  );
  return `<p>${stated}</p>${chunks.join("")}`;
}

const PAGE = pageOf({ plugins: [SUPERPOWERS, FIGMA, OURS], connectors: [GOOGLE_DRIVE, JAZ, GOOGLE_DRIVE], stated: "5 plugins" });

describe("plugin-directory-sweep", () => {
  it("reads each plugin and connector once from chunks that split a record", () => {
    const records = marketplaceRecords(PAGE);
    expect(records.map(({ kind, slug }) => `${kind} ${slug}`)).toEqual([
      "connector google-drive",
      "connector jaz-accounting",
      "plugin superpowers",
      "plugin figma",
      "plugin diy-accounting-submit",
    ]);
    expect(records[0]).toEqual({
      kind: "connector",
      title: "Google Drive",
      slug: "google-drive",
      description: "Search, read, and upload files instantly",
      maker: "Google",
      rank: 1,
    });
    expect(records[2]).toEqual({
      kind: "plugin",
      title: "Superpowers",
      slug: "superpowers",
      description: SUPERPOWERS.subheading,
      maker: "",
      rank: 10,
    });
  });

  it("counts a term over title, description and maker, in the page's rank order, with an unranked record last", () => {
    const rows = sweepTerms(marketplaceRecords(PAGE), ["accounting", "design", "google", "file", "landlord"]);
    expect(rows).toEqual([
      { directory: "claude", term: "accounting", matches: 2, ourPosition: 2, firstFive: ["Jaz Accounting", "DIY Accounting Submit"] },
      { directory: "claude", term: "design", matches: 1, ourPosition: null, firstFive: ["Figma"] },
      { directory: "claude", term: "google", matches: 1, ourPosition: null, firstFive: ["Google Drive"] },
      { directory: "claude", term: "file", matches: 2, ourPosition: null, firstFive: ["Google Drive", "Figma"] },
      { directory: "claude", term: "landlord", matches: 0, ourPosition: null, firstFive: [] },
    ]);
  });

  it("writes one CSV row per term, quoting a field that holds a comma", () => {
    const csv = toCsv([{ directory: "claude", term: "vat", matches: 2, ourPosition: null, firstFive: ["Carta, Inc", "Pennylane"] }]);
    expect(csv).toBe('directory,term,matches,our position,first five\nclaude,vat,2,,"Carta, Inc; Pennylane"\n');
  });

  it("fails and names the kind when the page holds no record of it", () => {
    expect(() => marketplaceRecords("<html></html>")).toThrow(/^No plugin record found in the marketplace page/);
    expect(() => marketplaceRecords(pageOf({ plugins: [], connectors: [JAZ] }))).toThrow(/^No plugin record found/);
    expect(() => marketplaceRecords(pageOf({ plugins: [FIGMA], connectors: [] }))).toThrow(/^No connector record found/);
    expect(() => marketplaceRecords("<html></html>")).toThrow(/the page's shape has changed/);
  });

  it("fails when the page says that it lists more plugins than it holds", () => {
    const page = pageOf({ plugins: [SUPERPOWERS], connectors: [JAZ], stated: "2,598<!-- --> plugins" });
    expect(statedCount(page)).toBe(2598);
    expect(() => marketplaceRecords(page)).toThrow(/lists 2598 plugins, and holds 2 records/);
    expect(statedCount(pageOf({ plugins: [SUPERPOWERS], connectors: [JAZ] }))).toBeNull();
  });
});
