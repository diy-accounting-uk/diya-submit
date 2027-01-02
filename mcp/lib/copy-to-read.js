// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// copy-to-read.js -- the read of a file that the person gives to a tool, and which copy of a workbook it takes when a
// package zip has the workbook twice or the whole package twice. The library stops with a SecondCopyError that describes each copy, and reads the package with the
// names given in `use`. It asks the same question again for a name that it does not know, so that name is refused here.

import { z } from "zod";
import { readBookSource } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import { PRODUCTS } from "@diy-accounting-uk/diya-gl/dist/app/lib/products.js";
import { CopyNotUsableError, refuseUnused, SecondCopyError } from "@diy-accounting-uk/diya-gl/dist/app/lib/second-copies.js";

import { flatRateWorkbookIn, withFlatRateScheme } from "../../app/services/vatFlatRate.js";

export const USE_INPUT = {
  use: z
    .array(z.string())
    .optional()
    .describe(
      "The names of the copies to read, as the person picked them, for a package zip that has a workbook or the whole package twice. " +
        "Leave it out at first. When the call is refused with the copies, show the person each one, ask which one is right, and call " +
        "again with its name. Never choose a copy yourself. Keep the names in each later call with the same file",
    ),
};

const isSameName = (one, other) => one.toLowerCase() === other.toLowerCase();
const isAmong = (names, name) => names.some((one) => isSameName(one, name));
const quoted = (name) => `"${name}"`;

function refuseNamesThatSettleNothing(use, question) {
  const names = question.copies.map(({ name }) => name);
  const unknown = use.find((name) => !isAmong([...names, ...question.answered], name));
  if (unknown !== undefined) {
    throw Object.assign(new CopyNotUsableError(`${quoted(unknown)} is not the name of a copy in this zip.`), { cause: question });
  }
  const given = names.filter((name) => isAmong(use, name));
  if (given.length > 1) {
    throw new CopyNotUsableError(`${given.map(quoted).join(" and ")} are copies of the same thing, and only one can be read.`);
  }
}

/** Refuses names of copies given with records that are no package. */
export function refuseUseWithoutAPackage(use = []) {
  refuseUnused(use, []);
}

/**
 * The book of a file that the person gave: a DIYA-GL book, a workbook or a package, with the copies that the person
 * picked. The book of a workbook on the VAT Flat Rate Scheme declares it.
 * @param {Uint8Array} bytes
 * @param {string} name - the file's name
 * @param {{yearEnd?: string, use?: string[], suiteConcepts?: Function}} [answers] - what the person answered about the year end and the
 *   copies; suiteConcepts is the library's reader of the tags in an accounts file
 * @returns {Promise<Object>} what the library reads; throws CopyNotUsableError for a name that is no copy of the package
 */
export async function readGivenFile(bytes, name, { use = [], ...answers } = {}) {
  let source;
  try {
    source = await readBookSource(bytes, name, { products: PRODUCTS, use, ...answers });
  } catch (error) {
    if (error instanceof SecondCopyError) refuseNamesThatSettleNothing(use, error);
    throw error;
  }
  // The library takes no notice of the names for a file that is no workbook.
  if (!source.workbookSet) {
    refuseUseWithoutAPackage(use);
    return source;
  }
  return (await flatRateWorkbookIn(source.workbookSet)) ? { ...source, book: withFlatRateScheme(source.book) } : source;
}
