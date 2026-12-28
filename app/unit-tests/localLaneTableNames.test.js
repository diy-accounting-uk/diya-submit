// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/localLaneTableNames.test.js -- the proxy lane runs the same handlers as the simulator lane, and the local
// server makes only the tables that the lane's settings name, so the proxy names each table that the simulator names.

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "dotenv";

const tableNames = (file) =>
  Object.entries(parse(readFileSync(file, "utf8")))
    .filter(([name, value]) => name.endsWith("TABLE_NAME") && value !== "")
    .map(([name]) => name);

describe("the tables of the local lanes", () => {
  it("are all named on the proxy when the simulator names them", () => {
    const onSimulator = tableNames(".env.simulator");
    const onProxy = tableNames(".env.proxy");
    expect(onSimulator).toContain("SUBSCRIPTIONS_DYNAMODB_TABLE_NAME");
    expect(onSimulator.filter((name) => !onProxy.includes(name))).toEqual([]);
  });
});
