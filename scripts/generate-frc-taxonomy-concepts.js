#!/usr/bin/env node
// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability CH-13 Map the FRC iXBRL taxonomy and validate accounts
// - **Use when:** an accounts builder writes a new FRC taxonomy name, the taxonomy year moves, or a generated iXBRL document needs checking against Companies House's validator.
// - **Does:** generate-frc-taxonomy-concepts.js reads the FRC's FRS 102 schemas at their own address, checks that each name the accounts builders write (frcNamesWritten) is defined there, stops with the names that are not, and writes the names to fixtures/frc-taxonomy/frs-102-2026-concepts.json. loadFrcTaxonomyConcepts loads and caches that list, and frcTaxonomyNames.test.js fails when the code and the list differ. validate-accounts-ixbrl.js posts a generated micro-entity iXBRL document to Companies House's public XBRL test validator over the network.
// - **Run:** `node scripts/generate-frc-taxonomy-concepts.js`; `npm run validate:accounts-ixbrl`; `node scripts/validate-accounts-ixbrl.js <path-to-ixbrl-file>`
// - **Entry:** `scripts/generate-frc-taxonomy-concepts.js:main`; `scripts/validate-accounts-ixbrl.js:main`; `app/services/accountsIxbrlCommon.js:loadFrcTaxonomyConcepts`
// - **Files:** scripts/generate-frc-taxonomy-concepts.js, scripts/validate-accounts-ixbrl.js
// - **Keywords:** frc taxonomy, frs 102, frs 105, ixbrl, concepts fixture, xbrl validator, companies house, taxonomy schema
// - **Related:** CH-08, CH-07
// @end-capability

/**
 *
 * Read the FRC's FRS 102 schemas, check that they define every name the accounts iXBRL builders
 * write (frcNamesWritten in app/services/accountsIxbrlCommon.js), and write those names out.
 * Reaches the network, so a person runs it; no test and no build does.
 *
 * Usage:
 *   node scripts/generate-frc-taxonomy-concepts.js
 *
 * Writes fixtures/frc-taxonomy/frs-102-2026-concepts.json. Run it when a builder writes a new name,
 * and when the entry point moves to a later FRC taxonomy year.
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { FRS_102_ENTRY_POINT, LANGUAGES_NAMESPACE, NAMESPACES, frcNamesWritten } from "../app/services/accountsIxbrlCommon.js";

// The entry point imports frc-core, which in turn imports these. Fetched directly here rather
// than by following <import> elements generically, because the closure is small, fixed, and
// known in advance.
const MODULE_URLS = {
  bus: "https://xbrl.frc.org.uk/cd/2026-01-01/business/bus-2026-01-01.xsd",
  core: "https://xbrl.frc.org.uk/fr/2026-01-01/core/frc-core-2026-01-01.xsd",
  direp: "https://xbrl.frc.org.uk/reports/2026-01-01/direp/direp-2026-01-01.xsd",
  accrep: "https://xbrl.frc.org.uk/reports/2026-01-01/accrep/accrep-2026-01-01.xsd",
  curr: "https://xbrl.frc.org.uk/cd/2026-01-01/currencies/currencies-2026-01-01.xsd",
  countries: "https://xbrl.frc.org.uk/cd/2026-01-01/countries-regions/countries-2026-01-01.xsd",
  lang: "https://xbrl.frc.org.uk/cd/2026-01-01/languages/languages-2026-01-01.xsd",
};

const OUTPUT_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "frc-taxonomy", "frs-102-2026-concepts.json");

async function fetchText(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Fetching ${url} failed with status ${response.status}`);
  }
  return response.text();
}

function extractElementNames(schemaXml) {
  const names = [];
  const elementPattern = /<(?:[a-zA-Z0-9]+:)?element\b[^>]*\bname="([^"]+)"/g;
  let match;
  while ((match = elementPattern.exec(schemaXml)) !== null) {
    names.push(match[1]);
  }
  return names;
}

function extractTargetNamespace(schemaXml) {
  const match = schemaXml.match(/targetNamespace="([^"]+)"/);
  if (!match) {
    throw new Error("No targetNamespace found in schema");
  }
  return match[1];
}

/**
 * The list the fixture holds: the written names, once the schemas are seen to define each of them in
 * the namespace the documents declare.
 * @param {string[]} writtenNames - qualified names, as frcNamesWritten returns them
 * @param {Record<string, string>} namespaces - the namespace the documents declare for each prefix
 * @param {Record<string, string>} schemas - the FRC's schema for each prefix, as XML text
 * @returns {{entryPoint: string, namespaces: Record<string, string>, concepts: string[]}}
 */
export function writtenTaxonomyNames(writtenNames, namespaces, schemas) {
  const defined = new Set();
  for (const [prefix, schemaXml] of Object.entries(schemas)) {
    const targetNamespace = extractTargetNamespace(schemaXml);
    if (targetNamespace !== namespaces[prefix]) {
      throw new Error(`The FRC's ${prefix} schema defines ${targetNamespace}, and the accounts declare ${namespaces[prefix]}`);
    }
    for (const name of extractElementNames(schemaXml)) defined.add(`${prefix}:${name}`);
  }
  const missing = writtenNames.filter((name) => !defined.has(name));
  if (missing.length > 0) {
    throw new Error(`The FRC's schemas do not define: ${missing.join(", ")}`);
  }
  return { entryPoint: FRS_102_ENTRY_POINT, namespaces, concepts: writtenNames };
}

async function main() {
  console.log(`Fetching entry point: ${FRS_102_ENTRY_POINT}`);
  await fetchText(FRS_102_ENTRY_POINT);

  const schemas = {};
  for (const [prefix, url] of Object.entries(MODULE_URLS)) {
    console.log(`Fetching ${prefix}: ${url}`);
    schemas[prefix] = await fetchText(url);
  }

  const output = writtenTaxonomyNames(frcNamesWritten(), { ...NAMESPACES, lang: LANGUAGES_NAMESPACE }, schemas);
  writeFileSync(OUTPUT_PATH, JSON.stringify(output, null, 2) + "\n");
  console.log(`Wrote ${output.concepts.length} names to ${OUTPUT_PATH}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
