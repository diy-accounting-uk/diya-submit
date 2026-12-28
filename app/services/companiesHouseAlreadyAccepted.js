// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/services/companiesHouseAlreadyAccepted.js
// Refuses a filing that Companies House has already accepted from the account. The lock of a filing
// ends when Companies House decides it, so this reads the receipts, which an acceptance writes before
// its lock ends: a page left open in another tab or on another device cannot file the same thing twice.

import { createHash } from "node:crypto";
import { listFilingsAcceptedFromAccount } from "../data/dynamoDbReceiptRepository.js";
import { http409ConflictResponse, http502BadGatewayResponse } from "../lib/httpResponseHelper.js";
import { createLogger } from "../lib/logger.js";
import { todayInLondon } from "../../web/public/lib/approval-date-check.js";
import { standsFor } from "../../web/public/lib/refused-companies-house-filing.js";

const logger = createLogger({ source: "app/services/companiesHouseAlreadyAccepted.js" });

// The day a filing was sent is known; the day Companies House accepted it is not, because one under the filer's own presenter
// is recorded only when its page asks.
const dayText = (isoTime) =>
  new Date(`${todayInLondon(new Date(isoTime))}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/**
 * What makes one filing its own: a hash of the fields that it files.
 * @param {object} fields
 * @returns {string}
 */
export const fingerprintOf = (fields) => createHash("sha256").update(JSON.stringify(fields)).digest("hex").slice(0, 16);

const DAY_MS = 24 * 60 * 60 * 1000;

// Accounts and a statement go after the day they are made up to. A receipt's id has the time in UTC, up to an hour behind the
// UK's day, so the read starts a day earlier.
const sentSinceOf = ({ periodEnd }) => (periodEnd ? new Date(Date.parse(periodEnd) - DAY_MS).toISOString().slice(0, 10) : undefined);

const isTheSame = (filing, accepted) =>
  filing.filingFingerprint
    ? accepted.filingFingerprint === filing.filingFingerprint
    : standsFor({ ...filing, sentAt: new Date().toISOString() }, accepted) === "same";

/**
 * Answers a 409 when Companies House has accepted the same filing from this account, a 502 when the receipts cannot be read, so
 * that the person learns that nothing was sent, or null. Called with the filing's
 * lock held, so no acceptance of the same filing can be on its way, and before its tokens and its fee. The test service
 * registers nothing, so a filing goes to it as often as it is sent.
 * @param {object} input
 * @param {string} input.userSub
 * @param {{kind: string, companyNumber?: string, periodEnd?: string, amended?: boolean, filingFingerprint?: string}} input.filing -
 *   accounts by their period end and a confirmation statement by its date; revised accounts and any other form by its fingerprint
 * @param {(accepted: {receiptId: string}) => Promise<object>} [input.describe] - more that the refusal says of the accepted filing
 * @param {object} input.request
 * @param {object} input.responseHeaders
 * @returns {Promise<object|null>}
 */
export async function refuseAcceptedFiling({ userSub, filing, request, responseHeaders, describe }) {
  if (process.env.COMPANIES_HOUSE_GATEWAY_TEST === "true") return null;
  let held;
  try {
    held = await listFilingsAcceptedFromAccount(userSub, filing.kind, { sentSince: sentSinceOf(filing) });
  } catch (error) {
    logger.error({ message: "Could not read the receipts before a Companies House filing", kind: filing.kind, error: error.message });
    return http502BadGatewayResponse({
      request,
      headers: { ...responseHeaders },
      message: "Submit could not read your receipts to see whether Companies House has this filing, so nothing has been sent. Try again.",
      error: { code: "receipts-unread" },
    });
  }
  // The latest one, because revised accounts take the place of those that they revise.
  const accepted = held.findLast((other) => isTheSame(filing, other));
  if (!accepted) return null;
  return http409ConflictResponse({
    request,
    headers: { ...responseHeaders },
    message: `You sent this filing on ${dayText(accepted.sentAt)}, and Companies House accepted it. Its receipt is on your Receipts page. Nothing more has been sent.`,
    error: {
      code: "COMPANIES_HOUSE_FILING_ACCEPTED",
      sentAt: accepted.sentAt,
      receiptId: accepted.receiptId,
      ...(await describe?.(accepted)),
    },
  });
}
