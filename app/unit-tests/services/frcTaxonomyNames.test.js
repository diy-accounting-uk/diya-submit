// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/services/frcTaxonomyNames.test.js
// The checked-in list of FRC taxonomy names is the names the accounts builders write, no more and no
// fewer, and the script that writes the list refuses a name the FRC's schemas do not define.

import { readFileSync } from "node:fs";
import { describe, test, expect } from "vitest";
import {
  LANGUAGES_NAMESPACE,
  NAMESPACES,
  buildOfficerContext,
  frcNamesWritten,
  loadFrcTaxonomyConcepts,
} from "@app/services/accountsIxbrlCommon.js";
import { inAccountsLanguage } from "@app/services/accountsLanguage.js";
import { accountsDocumentCases } from "@app/test-helpers/accountsDocumentCases.js";
import { writtenTaxonomyNames } from "../../../scripts/generate-frc-taxonomy-concepts.js";
import { validationSamples } from "../../../scripts/validate-accounts-ixbrl.js";

const CORRECTION = "run `node scripts/generate-frc-taxonomy-concepts.js` and commit the list it writes";
const BUILDER_SOURCES = [
  "app/services/accountsIxbrlCommon.js",
  "app/services/microEntityAccountsIxbrl.js",
  "app/services/smallCompanyAccountsIxbrl.js",
];
const PREFIXES = Object.keys({ ...NAMESPACES, lang: LANGUAGES_NAMESPACE }).join("|");

const notInList = (names) => {
  const listed = new Set(loadFrcTaxonomyConcepts());
  return [...new Set(names)].filter((name) => !listed.has(name));
};

describe("the FRC taxonomy names the accounts builders write", () => {
  test("are the names in the checked-in list", () => {
    const listed = loadFrcTaxonomyConcepts();
    const written = frcNamesWritten();
    expect(notInList(written), `written and not listed: ${CORRECTION}`).toEqual([]);
    expect(
      listed.filter((name) => !written.includes(name)),
      `listed and not written: ${CORRECTION}`,
    ).toEqual([]);
  });

  test.each(BUILDER_SOURCES)("%s names nothing outside the list", (path) => {
    const source = readFileSync(path, "utf8");
    const named = [...source.matchAll(/\bprefix: "([a-z]+)",\s*name: "([^"]+)"/g)].map(([, prefix, name]) => `${prefix}:${name}`);
    const literal = [...source.matchAll(new RegExp(`\\b(?:${PREFIXES}):[A-Z][\\w.-]*\\w`, "g"))].map(([name]) => name);
    expect(notInList([...named, ...literal]), `put the name in a table of accountsIxbrlCommon.js, then ${CORRECTION}`).toEqual([]);
  });

  test.each(["en", "cy"])("are all that a document carries, in language %s", (language) => {
    const documents = inAccountsLanguage(language, () => [
      ...validationSamples().map(([, xhtml]) => xhtml),
      ...accountsDocumentCases().map(({ xhtml }) => xhtml),
    ]);
    const carried = documents.flatMap((xhtml) =>
      [...xhtml.matchAll(new RegExp(`(?:name="|dimension="|">|<)((?:${PREFIXES}):[\\w.-]+)`, "g"))].map(([, name]) => name),
    );
    expect(carried.length).toBeGreaterThan(0);
    expect(notInList(carried)).toEqual([]);
  });

  test("have a member for each of forty directors, and the accounts refuse a forty-first", () => {
    const officerContext = (position) =>
      buildOfficerContext({
        additionalContexts: [],
        entityIdentifierXml: "",
        periodXml: { y2026: "" },
        refs: { current: "y2026" },
        position,
      });
    expect(officerContext(40)).toBe("y2026-director-40");
    expect(() => officerContext(41)).toThrow("The accounts can name 40 directors, and this one is number 41");
  });
});

describe("the script that writes the list", () => {
  const namespaces = { core: "http://example.test/core" };
  const schemas = {
    core: `<schema targetNamespace="http://example.test/core"><element id="core_First" name="First"/><element name="Second"/></schema>`,
  };

  test("writes the names the builders write and leaves out the rest of the schema", () => {
    expect(writtenTaxonomyNames(["core:First"], namespaces, schemas).concepts).toEqual(["core:First"]);
  });

  test("names each written name that the schemas do not define", () => {
    expect(() => writtenTaxonomyNames(["core:First", "core:Third", "bus:Fourth"], namespaces, schemas)).toThrow(
      "The FRC's schemas do not define: core:Third, bus:Fourth",
    );
  });

  test("refuses a schema whose namespace is not the one the documents declare", () => {
    expect(() => writtenTaxonomyNames(["core:First"], { core: "http://example.test/other" }, schemas)).toThrow(
      "The FRC's core schema defines http://example.test/core, and the accounts declare http://example.test/other",
    );
  });
});
