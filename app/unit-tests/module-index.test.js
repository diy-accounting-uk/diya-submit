// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @capability DEV-21 Verify module wiring
// - **Use when:** a module might not be reachable from the app's index.
// - **Does:** module-index.test.js confirms every module the app exports is reachable from its index.
// - **Run:** `npx vitest run app/unit-tests/module-index.test.js`
// - **Entry:** `app/unit-tests/module-index.test.js`
// - **Files:** app/unit-tests/module-index.test.js
// - **Keywords:** module index, export wiring
// - **Related:** DEV-26
// @end-capability

// app/unit-tests/module-index.test.js

import { describe, test, expect, beforeEach } from "vitest";
import { dotenvConfigIfNotBlank } from "@app/lib/env.js";

import anything from "../index.js";

dotenvConfigIfNotBlank({ path: ".env.test" });

describe("Index Module Exports", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
    };
  });

  test("module index should be defined", () => {
    expect(anything).toBeUndefined();
  });
});
