// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// attached-records.js -- the book.toml and lines.jsonl that a call carries, read and checked against the
// published schema as diya-gl.co.uk and Submit's forms check a DIYA-GL book. Records that those pages would not
// open are refused here, with each fault's entry and field, so that no link leads to a page that refuses them.

import { nodeResourceLoader, SCHEMA_RESOURCES, schemaVersionOf } from "@diy-accounting-uk/diya-gl/dist/app/lib/app-resources.js";
import { writeBookJson } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { readDiyaGlFiles } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-loader.js";
import { validateBook, validateLines } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-schema.js";
import { migrateToV5 } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-v5.js";

const FAULTS_SHOWN = 10;

const WHAT_TO_DO =
  "Correct each one in the records and attach them again. Call book_format and copy its example, one whole valid DIYA-GL book; " +
  "it answers the fields too. Nothing has been worked out.";

function refusal(faults, count = faults.length) {
  const more = count > FAULTS_SHOWN ? [`and ${count - FAULTS_SHOWN} more`] : [];
  const list = [...faults.slice(0, FAULTS_SHOWN), ...more].map((fault) => `- ${fault}`).join("\n");
  return new Error(`These records are not a DIYA-GL book that DIY Accounting Submit or diya-gl.co.uk can open.\n${list}\n${WHAT_TO_DO}`);
}

function refuseUnreadableRows(linesJsonl) {
  const faults = [];
  linesJsonl.split("\n").forEach((text, index) => {
    if (!text.trim()) return;
    try {
      const line = JSON.parse(text);
      if (line === null || typeof line !== "object" || Array.isArray(line)) faults.push(`lines.jsonl, row ${index + 1}: not a JSON object`);
    } catch (error) {
      faults.push(`lines.jsonl, row ${index + 1}: not JSON (${error.message})`);
    }
  });
  if (faults.length > 0) throw refusal(faults);
}

const stepsOf = (pointer) =>
  pointer
    .split("/")
    .filter(Boolean)
    .map((step) => step.replaceAll("~1", "/").replaceAll("~0", "~"));

const valueAt = (value, steps) => steps.reduce((inner, step) => inner?.[step], value);

// The part of a published schema that a place in a book answers to.
function schemaAt(root, steps) {
  const resolved = (schema) => (schema?.$ref ? resolved(valueAt(root, stepsOf(schema.$ref.slice(1)))) : schema);
  return steps.reduce((outer, step) => {
    const schema = resolved(outer);
    const byPattern = Object.entries(schema?.patternProperties ?? {}).find(([pattern]) => new RegExp(pattern).test(step))?.[1];
    return schema?.properties?.[step] ?? byPattern ?? schema?.items ?? schema?.additionalProperties;
  }, root);
}

// The library's fault as the object it is in, the place inside it and what is wrong there. Its other faults, which hold
// one entry to another, name both already and have no place.
const FAULT = /^(book|line \d+ \([^)]*\): )(\S*) (must .+)$/;

function explained(error, part) {
  const [, , pointer, words] = error.match(FAULT) ?? [];
  if (!words) return `${part.place}: ${error.replace(/^line \d+ \([^)]*\): /, "")}`;
  const steps = stepsOf(pointer);
  const place = [part.place, ...steps].join(", ");
  const allowed = schemaAt(part.schema, steps)?.enum;
  if (!allowed || !words.includes("allowed values")) return `${place}: ${words}`;
  return `${place}: ${JSON.stringify(valueAt(part.whole, steps))} must be one of ${allowed.map((value) => JSON.stringify(value)).join(", ")}`;
}

const schemaOf = async (version, file) => JSON.parse(await nodeResourceLoader().readText(SCHEMA_RESOURCES[version][file]));

async function refuseFaults(book, lines) {
  const bookErrors = [...new Set(validateBook(book).errors)];
  const lineErrors = [...new Set(validateLines(lines, book).errors)];
  const count = bookErrors.length + lineErrors.length;
  if (count === 0) return;
  const version = schemaVersionOf(book);
  const [bookSchema, lineSchema] = await Promise.all(["book", "lines"].map((file) => schemaOf(version, file)));
  const bookPart = { place: "book.toml", whole: book, schema: bookSchema };
  const linePart = (error) => {
    const [label, number] = error.match(/^line (\d+) \([^)]*\)/);
    return { place: `lines.jsonl, ${label}`, whole: lines[number - 1], schema: lineSchema };
  };
  const faults = [
    ...bookErrors.slice(0, FAULTS_SHOWN).map((error) => explained(error, bookPart)),
    ...lineErrors.slice(0, FAULTS_SHOWN).map((error) => explained(error, linePart(error))),
  ];
  throw refusal(faults, count);
}

/**
 * The DIYA-GL book of a book.toml and a lines.jsonl. An empty lines.jsonl is a book with no line.
 * A book in a later format than the library reads throws the library's LaterFormatError, which tool-error-text.js words.
 * @param {{bookToml?: string, linesJsonl?: string}} texts
 * @returns {Promise<{book: Object, lines: Object[]}>}
 */
export async function readRecordTexts({ bookToml, linesJsonl }) {
  if (!bookToml || typeof linesJsonl !== "string") {
    const missing = [!bookToml ? "bookToml" : null, typeof linesJsonl !== "string" ? "linesJsonl" : null].filter(Boolean).join(" and ");
    throw new Error(
      `Attach the records as bookToml with linesJsonl, or as base64. This call has no ${missing}. Records with no line yet have an empty linesJsonl.`,
    );
  }
  refuseUnreadableRows(linesJsonl);
  let read;
  try {
    read = readDiyaGlFiles(bookToml, linesJsonl);
  } catch (error) {
    throw refusal([`book.toml: ${error.message.trim()}`]);
  }
  const { book, lines } = read;
  await refuseFaults(book, lines);
  try {
    const records = migrateToV5(book, lines);
    // Every link and hand-off writes the book again, and the writer holds it to more than the schema does.
    writeBookJson(records.book, records.lines);
    return records;
  } catch (error) {
    throw refusal([`book.toml: ${error.message}`]);
  }
}
