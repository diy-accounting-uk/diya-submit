// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LaterFormatError } from "@diy-accounting-uk/diya-gl/dist/app/lib/app-resources.js";
import {
  ChangedPackageError,
  InvalidDiyaGlBookError,
  PackagePartError,
  UnknownBookSourceError,
  XlsBookSourceError,
} from "@diy-accounting-uk/diya-gl/dist/app/lib/diya-gl-interchange.js";
import {
  CopyNotUsableError,
  RenamedFilesError,
  SecondCopyError,
  UnreadableWorkbookError,
} from "@diy-accounting-uk/diya-gl/dist/app/lib/second-copies.js";
import { OlderPackageError } from "@diy-accounting-uk/diya-gl/dist/app/lib/workbook-layouts.js";

import { bookInFormat, bytesOfBook, UNKNOWN_NEED, withUnknownNeed } from "../../app/test-helpers/bookFormats.js";
import { createSession } from "../lib/book-tools.js";
import { HOSTED_OVERRIDES } from "../lib/hosted-tools.js";
import { deriveUkPropertyPeriod } from "../lib/itsa-tools.js";
import { submitVatReturn } from "../lib/submit-tools.js";
import { toolErrorText } from "../lib/tool-error-text.js";

// What a page or a command has, and a chat has not.
const A_PAGE_S_WORDS = /reload|this page|in the form\b(?! that)|update DIYA-GL/i;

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

describe("a DIYA-GL book that needs what the library does not know", () => {
  const NEED = new RegExp(
    `The figures of this DIYA-GL book need "${UNKNOWN_NEED}", which this connector does not know yet, so it gives no figure from the book`,
  );
  // process.cwd() is mcp/ here, and the fixture books are the repository's.
  const document = (kind) => {
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(new URL("../..", import.meta.url).pathname);
    const book = withUnknownNeed(bookInFormat("diya-gl/5", kind));
    cwd.mockRestore();
    return book;
  };

  beforeEach(() => {
    vi.stubEnv("DIYA_SUBMIT_BASE_URL", "https://ci.submit.diyaccounting.co.uk");
    vi.stubEnv("DIY_SUBMIT_BASE_URL", "https://ci.submit.diyaccounting.co.uk");
  });
  afterEach(() => vi.unstubAllEnvs());

  const textOf = (call) =>
    call.then(
      () => "no refusal",
      (error) => toolErrorText(error),
    );

  it.each(["derive_vat_return", "prepare_vat_return", "prepare_micro_entity_accounts", "prepare_small_company_accounts"])(
    "%s says what the book needs, and sends nobody to reload a page",
    async (name) => {
      const params = { periodEnd: "2025-06-30", base64: bytesOfBook(document("company")).toString("base64"), fileName: "book.json" };
      const text = await textOf(HOSTED_OVERRIDES[name].handler(createSession(), params));
      expect(text).toMatch(NEED);
      expect(text).not.toMatch(A_PAGE_S_WORDS);
    },
  );

  it("keeps the words that a tool puts round the refusal", async () => {
    const { book, lines } = document("company");
    const text = await textOf(submitVatReturn({ ...createSession(), book, lines }, { vatNumber: "123456789", periodEnd: "2025-06-30" }));
    expect(text).toMatch(new RegExp(`^submit_vat_return: ${NEED.source}`));
    expect(text).toMatch(/ask again\. Nothing was filed\.$/);
    expect(text).not.toMatch(A_PAGE_S_WORDS);
  });

  it("is said of property figures too", async () => {
    const { book, lines } = document("sole-trader");
    const period = { periodStartDate: "2026-04-06", periodEndDate: "2026-07-05" };
    const text = await textOf((async () => deriveUkPropertyPeriod({ ...createSession(), book, lines }, period))());
    expect(text).toMatch(NEED);
    expect(text).not.toMatch(A_PAGE_S_WORDS);
  });
});

describe("the library's other refusals of a file", () => {
  const COPIES = [
    { name: "Sales.xlsx", saved: "2026-04-02", entries: { count: 2, total: 30 } },
    { name: "Sales old.xlsx", saved: null, problem: "does not open, because it has a password or is damaged" },
  ];

  it.each([
    new LaterFormatError("diya-gl/9"),
    new OlderPackageError({ id: "older", product: "ltd" }, "2012-03-31"),
    new ChangedPackageError({ productName: "Company", findings: [] }, { message: "Sales.xlsx is not in this zip.", details: [] }),
    new RenamedFilesError([{ file: "Sales.xlsx", names: ["Takings.xlsx"] }]),
    new UnreadableWorkbookError("Sales.xlsx"),
    new PackagePartError("Sales.xlsx", "one workbook of a package"),
    new UnknownBookSourceError(),
    new XlsBookSourceError("accounts.xls"),
    new InvalidDiyaGlBookError(["the fault"]),
    new SecondCopyError("This zip has two copies of Sales.xlsx. Which one is right?", COPIES, []),
    new CopyNotUsableError('"Sales old.xlsx" does not open. Open the zip again and choose another copy.'),
  ])("$name has no words for a page", (error) => {
    expect(toolErrorText(error)).not.toMatch(A_PAGE_S_WORDS);
  });

  it("an older package still says where to send it", () => {
    expect(toolErrorText(new OlderPackageError({ id: "older", product: "ltd" }, "2012-03-31"))).toMatch(
      /Send the zip to support@diyaccounting\.co\.uk and we will tell you when we do\.$/,
    );
  });

  it("offers no copy that cannot be read, and keeps the answers to the questions before", () => {
    const text = toolErrorText(new SecondCopyError("Which one is right?", COPIES, ["Purchases.xlsx"]));
    expect(text).toContain('- "Sales.xlsx", last saved 2 April 2026, 2 entries that come to £30.00');
    expect(text).toContain('- "Sales old.xlsx", does not open, because it has a password or is damaged');
    expect(text.match(/^use: .*$/gm)).toEqual(['use: ["Purchases.xlsx","Sales.xlsx"]']);
  });

  it("offers nothing when no copy can be read", () => {
    const text = toolErrorText(new SecondCopyError("Which one is right?", [COPIES[1], { ...COPIES[1], name: "Sales new.xlsx" }], []));
    expect(text).toMatch(/None of them can be read\. Tell the person\.$/);
    expect(text).not.toContain("use:");
  });

  it("asks whether to read the package without a workbook that is no file of it", () => {
    const question = new SecondCopyError(
      'The accounts read figures from "Budget.xlsx", which is no file of the package. Put its entries in a file of the package, or read the package without it.',
      [{ name: "without Budget.xlsx" }],
      [],
    );
    const text = toolErrorText(question);
    expect(text).toContain("Ask the person which of the two they want, and never choose for them.");
    expect(text).toMatch(/use: \["without Budget\.xlsx"\]$/);
  });
});
