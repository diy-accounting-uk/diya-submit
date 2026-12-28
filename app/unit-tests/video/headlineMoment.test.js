// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { describe, test, expect } from "vitest";
import { headlineMoment } from "../../../scripts/lib/video/headlineMoment.js";

describe("when a step's headline goes up", () => {
  test("a scroll step's headline waits until the page has moved", () => {
    expect(headlineMoment("scroll")).toBe("after");
  });

  test("a step with a target waits for the target's box", () => {
    for (const action of ["click", "point", "type", "fill", "select", "highlight"]) expect(headlineMoment(action)).toBe("target");
  });

  test("a save waits for the Save button's box", () => {
    expect(headlineMoment("sheetSave")).toBe("target");
  });

  test("a goto waits for the new document, and a step with no target shows its headline first", () => {
    expect(headlineMoment("goto")).toBe("navigation");
    expect(headlineMoment("hold")).toBe("before");
  });

  test("a step that waits for an answer shows its headline on the answer", () => {
    expect(headlineMoment("await")).toBe("after");
    expect(headlineMoment("companiesHouseAskAgain")).toBe("after");
  });

  test("a step on the pages that ask for permission shows none over them", () => {
    expect(headlineMoment("hmrcAuthorise")).toBe("never");
    expect(headlineMoment("companiesHouseAuthorise")).toBe("never");
  });
});
