// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { describe, expect, it } from "vitest";
import { InvalidDiyaGlBookError } from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";

import { toolErrorText } from "../lib/tool-error-text.js";

describe("what a tool that failed answers", () => {
  it("has each reason of the library's refusal under its message", () => {
    const refusal = new InvalidDiyaGlBookError(["the first fault", "the second fault"]);
    expect(toolErrorText(refusal)).toBe(`${refusal.message}\n- the first fault\n- the second fault`);
  });

  it("is the message alone where there is no list", () => {
    expect(toolErrorText(new Error("No book is loaded."))).toBe("No book is loaded.");
    expect(toolErrorText(Object.assign(new Error("Refused."), { details: { code: "X" } }))).toBe("Refused.");
  });
});
