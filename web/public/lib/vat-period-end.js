// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/vat-period-end.js
// HMRC takes a VAT return from the day after its period ends, by the day in the UK, and refuses one sent
// on the last day itself. The VAT form and the VAT return route share the rule.

import { todayInLondon } from "./approval-date-check.js";

/**
 * Whether the last day of a period is past in the UK.
 * @param {string} periodEnd - YYYY-MM-DD
 * @param {Date} now
 */
export function hasPeriodEnded(periodEnd, now) {
  return String(periodEnd) < todayInLondon(now);
}

/**
 * The first day on which HMRC takes the return for a period, as YYYY-MM-DD.
 * @param {string} periodEnd - YYYY-MM-DD
 */
export function firstSendDay(periodEnd) {
  const [year, month, day] = periodEnd.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

if (typeof window !== "undefined") window.vatPeriodEnd = { hasPeriodEnded, firstSendDay };
