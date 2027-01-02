// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/test-helpers/fraudPreventionPackage.js
// A test of the fraud prevention headers that a caller sends runs with the closed package, which the switch turns on.

export const sendsFraudPreventionHeaders = process.env.DIYA_FRAUD_PREVENTION_HEADERS === "true";

/** Skips the running test, with the reason, when no fraud prevention header is sent. Takes `skip` of Vitest's test context. */
export function needsFraudPreventionHeaders(skip) {
  skip(!sendsFraudPreventionHeaders, "the closed package @diya-private/fraud-prevention is off: DIYA_FRAUD_PREVENTION_HEADERS is not true");
}
