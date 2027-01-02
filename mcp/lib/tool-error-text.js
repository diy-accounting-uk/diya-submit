// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// tool-error-text.js -- what a tool that failed answers. The library words its refusals for a page or a command, so
// one that tells the person to do what a chat has no means for gets words of its own here: to reload a page, to type in
// a form, to pick a copy on the screen, or to make an edit that the connector has no tool for. Any other refusal keeps the
// library's words, with its reasons under its message when it has them in a list, which a page shows behind "Details".

import { diyaGlBaseUrl } from "./accounts-tools.js";

const newerVersionElsewhere = () =>
  `The person can open the DIYA-GL book at ${diyaGlBaseUrl()} and work on it there. If the connector runs on the person's own computer, ` +
  "they can update it, start it again and ask again.";

const laterFormatRefusal = ({ format }) =>
  `This DIYA-GL book is in the format ${format}, from a newer version of DIYA-GL than this connector reads. Nothing was changed. ` +
  newerVersionElsewhere();

function unknownNeedRefusal({ needs }) {
  const what = needs.map(({ words }) => `"${words}"`).join(", ");
  return (
    `The figures of this DIYA-GL book need ${what}, which this connector does not know yet, so it gives no figure from the book. ` +
    `The records are not changed. ${newerVersionElsewhere()}`
  );
}

const wouldNotOpenRefusal = ({ inPlainWords }) =>
  `Refused, because the saved DIYA-GL book would not open again. ${inPlainWords} Nothing was saved, and the DIYA-GL book is as it ` +
  `was. For a step that no tool here does, the person can open the DIYA-GL book at ${diyaGlBaseUrl()} and work on it there.`;

const withReasons = (message, reasons) => [message, ...reasons.map((reason) => `- ${reason}`)].join("\n");

const callWith = ({ answered }, { name }) => `use: ${JSON.stringify([...answered, name])}`;

function secondCopyRefusal(question) {
  const { message, copies, details } = question;
  // A workbook outside the package is no copy: the one answer to it is to read the package without it.
  if (copies.length === 1) {
    return (
      `${message} Ask the person which of the two they want, and never choose for them. To read the package without it, call the ` +
      `same tool again with all that this call had, and ${callWith(question, copies[0])}`
    );
  }
  const readable = copies.filter(({ problem }) => !problem);
  if (readable.length === 0) return `${withReasons(message, details)}\nNone of them can be read. Tell the person.`;
  return [
    withReasons(message, details),
    "Show the person each copy and ask which one is right. Never choose one yourself. Then call the same tool again with all that this " +
      "call had, and the line of the copy that the person picked:",
    ...readable.map((copy) => callWith(question, copy)),
  ].join("\n");
}

function copyNotUsableRefusal({ message, cause }) {
  if (cause?.name === "SecondCopyError") return `${message} ${secondCopyRefusal(cause)}`;
  return (
    `${message} Call the same tool again without that name in use. When it then asks which copy is right, ask the person, and ` +
    "never choose one yourself."
  );
}

const olderPackageRefusal = ({ message }) => message.replace(", or type your figures in the form.", ".");

// By name, because a service of the app can hold a library of its own, whose classes are not this connector's.
const REFUSALS = {
  LaterFormatError: laterFormatRefusal,
  UnknownNeedError: unknownNeedRefusal,
  BookWouldNotOpenError: wouldNotOpenRefusal,
  SecondCopyError: secondCopyRefusal,
  CopyNotUsableError: copyNotUsableRefusal,
  OlderPackageError: olderPackageRefusal,
};

const refusalInWords = (err) => REFUSALS[err?.name]?.(err);
const withoutStop = (text) => text.replace(/\.$/, "");

/**
 * @param {*} err - what the tool's handler threw
 * @returns {string}
 */
export function toolErrorText(err) {
  const own = refusalInWords(err);
  if (own) return own;
  const message = err?.message ?? String(err);
  // A tool that puts its name before a refusal, or what was not filed after it, holds the library's words in its own.
  const held = refusalInWords(err?.cause);
  if (held) return message.replace(withoutStop(err.cause.message), () => withoutStop(held));
  return err?.details?.length > 0 ? withReasons(message, err.details) : message;
}
