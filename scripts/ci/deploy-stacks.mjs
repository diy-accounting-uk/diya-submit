#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// Prints the stacks of a cdk deploy, one a line: the named ones and, from the synthesised cloud assembly, the ones
// they depend on, which cdk deploys first unless it has --exclusively.
// Usage: node scripts/ci/deploy-stacks.mjs --stacks "<name> <name>" [--assembly <cdk output folder>]

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const isStack = (artifact) => artifact?.type === "aws:cloudformation:stack";

/** The names, then the name of every stack that they depend on, in the assembly's manifest. */
export function withDependencies(names, manifest) {
  const artifacts = manifest.artifacts ?? {};
  const nameOf = (id) => artifacts[id].properties?.stackName ?? id;
  const idOf = new Map(
    Object.keys(artifacts)
      .filter((id) => isStack(artifacts[id]))
      .map((id) => [nameOf(id), id]),
  );
  const found = new Set();
  const visit = (name) => {
    if (found.has(name)) return;
    found.add(name);
    const dependencies = artifacts[idOf.get(name)]?.dependencies ?? [];
    dependencies.filter((id) => isStack(artifacts[id])).forEach((id) => visit(nameOf(id)));
  };
  names.forEach(visit);
  return [...found];
}

/** The stacks of a deploy. cdk writes the manifest when it has synthesised; until then only the names are known. */
export function stacksOfDeploy(names, assembly) {
  const manifest = assembly && join(assembly, "manifest.json");
  if (!manifest || !existsSync(manifest)) return names;
  return withDependencies(names, JSON.parse(readFileSync(manifest, "utf8")));
}

export function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, "")] = argv[i + 1];
  return args;
}

export const splitNames = (list) => (list ?? "").split(/\s+/).filter(Boolean);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseArgs(process.argv.slice(2));
  const names = splitNames(args.stacks);
  if (names.length === 0) {
    console.error('Usage: deploy-stacks.mjs --stacks "<name> <name>" [--assembly <cdk output folder>]');
    process.exit(2);
  }
  console.log(stacksOfDeploy(names, args.assembly).join("\n"));
}
