// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/vat-period-end.test.js

import { describe, it, expect } from "vitest";
import { firstSendDay, hasPeriodEnded } from "../public/lib/vat-period-end.js";

describe("the last day of a VAT period", () => {
  it.each([
    ["in winter at noon", "2026-12-15T12:00:00Z", ["2026-12-14", "2026-12-15", "2026-12-16"]],
    ["in winter just before midnight", "2026-12-31T23:59:59Z", ["2026-12-30", "2026-12-31", "2027-01-01"]],
    ["in winter at midnight", "2027-01-01T00:00:00Z", ["2026-12-31", "2027-01-01", "2027-01-02"]],
    ["in summer time just before midnight in the UK", "2026-06-30T22:59:59Z", ["2026-06-29", "2026-06-30", "2026-07-01"]],
    ["in summer time at midnight in the UK", "2026-06-30T23:00:00Z", ["2026-06-30", "2026-07-01", "2026-07-02"]],
  ])("is past %s when it is yesterday in the UK, and not when it is today or tomorrow", (name, now, days) => {
    expect(days.map((day) => hasPeriodEnded(day, new Date(now)))).toEqual([true, false, false]);
  });

  it("gives the day after it as the first day to send the return", () => {
    expect(firstSendDay("2026-12-31")).toBe("2027-01-01");
    expect(firstSendDay("2028-02-28")).toBe("2028-02-29");
    expect(firstSendDay("2026-03-28")).toBe("2026-03-29");
    expect(firstSendDay("2026-10-25")).toBe("2026-10-26");
  });
});
