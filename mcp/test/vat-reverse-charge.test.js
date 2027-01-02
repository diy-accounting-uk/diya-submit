// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// What the connector says of a spreadsheet's sub-contractors' bills with no VAT, which can be reverse charges.

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const engine = vi.hoisted(() => ({ change: (derived) => derived }));
vi.mock("@diy-accounting-uk/diya-gl", async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, deriveVatReturn: async (...given) => engine.change(await original.deriveVatReturn(...given)) };
});

const { createSession, openBook } = await import("../lib/book-tools.js");
const { prepareVatReturn } = await import("../lib/handoff-tools.js");
const { deriveVatReturn } = await import("../lib/vat-tools.js");

const FIXTURE = join(resolve(dirname(fileURLToPath(import.meta.url)), "fixtures"), "brickwork-pro-ltd-vat");
const PERIOD = { periodEnd: "2025-06-30" };
const DIFFERENCE = "1 sales and purchases line is not standard rated: box 1 £10.00 (workbook £5.00).";
const LIBRARY_NOTE = "1 purchase has a CIS deduction and no VAT (PUR-0011), so box 1 may lack VAT. Give the line tax code RC.";

describe("a sub-contractor's bill with no VAT, which can be a reverse charge", () => {
  let session;
  beforeEach(async () => {
    vi.stubEnv("DIY_SUBMIT_BASE_URL", "https://submit.example.test/");
    session = createSession();
    await openBook(session, { path: FIXTURE });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const saying = (vat, workbookDifference) => (derived) => ({
    ...derived,
    workbookDifference,
    notes: ["The first note.", workbookDifference],
    reverseChargeUnsaid: { entryNumbers: ["PUR-0011"], vat },
  });

  it("is said once, with the correction that the person can make, by both tools", async () => {
    engine.change = saying(1800, `${DIFFERENCE} ${LIBRARY_NOTE}`);
    for (const tool of [deriveVatReturn, prepareVatReturn]) {
      const answer = await tool(session, PERIOD);
      expect(answer.reverseChargeNote).toContain("box 1 and box 4 are each too low by up to £1,800.00, and box 5 is right.");
      expect(answer.reverseChargeNote).toContain("open Vatreturns.xlsx and add that VAT to G9 and to G15");
      expect(JSON.stringify(answer)).not.toMatch(/PUR-0011|tax code RC/);
    }
    const { notes, workbookDifference } = await deriveVatReturn(session, PERIOD);
    expect(notes).toEqual(["The first note.", DIFFERENCE]);
    expect(workbookDifference).toBe(DIFFERENCE);
  });

  it("leaves no empty note where the library says nothing else of the workbook", async () => {
    engine.change = saying(-100, LIBRARY_NOTE);
    const { notes, workbookDifference, reverseChargeNote } = await deriveVatReturn(session, PERIOD);
    expect(notes).toEqual(["The first note."]);
    expect(workbookDifference).toBeNull();
    expect(reverseChargeNote).toContain("each too high by up to £100.00");
  });

  it("is not spoken of for a return that has none", async () => {
    engine.change = (derived) => derived;
    for (const tool of [deriveVatReturn, prepareVatReturn]) expect(await tool(session, PERIOD)).not.toHaveProperty("reverseChargeNote");
  });
});
