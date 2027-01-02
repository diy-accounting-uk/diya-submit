// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/services/paypalTransactions.test.js

import { describe, expect, test } from "vitest";
import { adaptTransactions, isScaffolding } from "@app/services/paypalTransactions.js";

const record = (code, amount, currency = "GBP") => ({
  transaction_info: {
    transaction_id: `TXN${code}`,
    transaction_event_code: code,
    transaction_initiation_date: "2026-10-08T10:00:00+0000",
    transaction_amount: { currency_code: currency, value: amount },
    transaction_status: "S",
  },
});
const isScaffoldingAlone = (raw) => {
  const { adaptedRecords, byId } = adaptTransactions([raw]);
  return isScaffolding(adaptedRecords[0], byId);
};

describe("isScaffolding of a settled record read with no other", () => {
  test.each(["T1105", "T1111", "T2102", "T2104", "T2106", "T2108", "T2112", "T2115", "T2121", "T2123", "T2125"])(
    "%s releases a hold",
    (code) => {
      expect(isScaffoldingAlone(record(code, "45.00"))).toBe(true);
      expect(isScaffoldingAlone(record(code, "45.00", "USD"))).toBe(true);
    },
  );

  test.each(["T1110", "T1500", "T1501", "T1502", "T1503", "T2101", "T2103", "T2105", "T2107", "T2111", "T2114", "T2120", "T2122", "T2124"])(
    "%s places a hold",
    (code) => {
      expect(isScaffoldingAlone(record(code, "-45.00"))).toBe(true);
    },
  );

  test.each([
    ["T0013", "45.00"],
    ["T0006", "45.00"],
    ["T0500", "-45.00"],
    ["T1107", "-45.00"],
    ["T2110", "45.00"],
  ])("%s moves money", (code, amount) => {
    expect(isScaffoldingAlone(record(code, amount))).toBe(false);
  });
});
