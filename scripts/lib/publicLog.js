// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// What a script may print about a person. The log of a GitHub Actions run in this repository is
// public, so a script that runs there prints HIDDEN in place of a value that names a person. On a
// laptop it prints the value.

export const HIDDEN = "[hidden]";

export const isPublicLog = () => process.env.GITHUB_ACTIONS === "true";

/** The value on a laptop, and HIDDEN in a public log. */
export function shown(value) {
  return isPublicLog() ? HIDDEN : value;
}

/**
 * Tells the runner to replace the value with *** in every later line of the job. It writes to
 * stderr on request, for a script whose stdout is read by another command.
 */
export function maskInLog(value, write = (line) => process.stdout.write(line)) {
  if (!isPublicLog() || !value) return;
  // The runner decodes these three sequences in a command's value.
  const encoded = String(value).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
  write(`::add-mask::${encoded}\n`);
}
