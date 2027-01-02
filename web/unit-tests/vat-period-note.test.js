// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @vitest-environment happy-dom

// web/unit-tests/vat-period-note.test.js

import { beforeEach, describe, expect, test } from "vitest";
import { showPeriodNote } from "../public/lib/vat-statement.js";

const REVERSE_CHARGE = "1 bill has no VAT.";
const BEFORE_START = "2 entries are in no box.";

describe("the notes beside the VAT boxes", () => {
  let note;
  beforeEach(() => {
    document.body.innerHTML = `<p id="vatPeriodNote" role="status"></p>`;
    note = document.getElementById("vatPeriodNote");
  });
  const partsOf = () => [...note.children].map((part) => part.textContent);

  test("each have a part of their own, in the order given, with a space between", () => {
    showPeriodNote([REVERSE_CHARGE, BEFORE_START]);
    expect(partsOf()).toEqual([REVERSE_CHARGE, BEFORE_START]);
    expect(note.textContent).toBe(`${REVERSE_CHARGE} ${BEFORE_START}`);
  });

  test("are written again only when a word or the order changes, because the region speaks each writing", () => {
    showPeriodNote([REVERSE_CHARGE, BEFORE_START]);
    const first = note.firstChild;
    showPeriodNote([REVERSE_CHARGE, BEFORE_START]);
    expect(note.firstChild).toBe(first);
    for (const changed of [[BEFORE_START, REVERSE_CHARGE], [BEFORE_START], ["3 bills have no VAT."]]) {
      showPeriodNote(changed);
      expect(partsOf()).toEqual(changed);
    }
  });

  test("leave the region empty when there is none, so that it takes no room", () => {
    showPeriodNote([REVERSE_CHARGE]);
    showPeriodNote([]);
    expect(note.childNodes).toHaveLength(0);
  });
});
