// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/submitReturnOffCamera.test.js
//
// The scene after a filing opens on the page that submitReturn leaves, so nothing of the filing or of
// developer mode may be left on it.

import { describe, test, expect, vi, beforeEach, afterEach } from "vitest";

const DEVELOPER_FLAG = "showDeveloperOptions";
const PAGE_BEFORE = "http://localhost:3000/hmrc/vat/vatObligations.html";
const FILING_PAGE = "http://localhost:3000/hmrc/vat/submitVat.html";

const { state, stored } = vi.hoisted(() => ({ state: { url: "", failsAt: null }, stored: new Map() }));

vi.mock("../../../scripts/lib/video/behaviourSteps.js", () => {
  const noop = async () => {};
  return {
    goToHomePageUsingMainNav: noop,
    initSubmitVat: async () => {
      state.url = "http://localhost:3000/hmrc/vat/submitVat.html";
    },
    fillInVat9Box: async () => void stored.set("showDeveloperOptions", "true"),
    submitFormVat: noop,
    refuseCookiesHmrc: noop,
    goToHmrcAuth: noop,
    initHmrcAuth: noop,
    fillInHmrcAuth: noop,
    submitHmrcAuth: noop,
    grantPermissionHmrcAuth: noop,
    completeVat: noop,
    verifyVatSubmission: async () => {
      if (state.failsAt === "receipt") throw new Error("no receipt");
    },
  };
});

import { executeAction } from "../../../scripts/lib/video/actions.js";

const loads = [];
const page = {
  url: () => state.url,
  waitForURL: async () => {},
  locator: (selector) => ({ inputValue: async () => (selector === "#periodStart" ? "2026-01-01" : "2026-03-31") }),
  evaluate: async (fn) => fn(),
  goto: async (url) => {
    loads.push({ url, developerMode: stored.has(DEVELOPER_FLAG) });
    state.url = url;
  },
};
const context = () => ({
  baseUrl: "http://localhost:3000",
  sceneId: "submit-open-return",
  stepIndex: 0,
  timeoutMs: 1000,
  values: {},
  journey: { hmrcUser: { username: "user", password: "pass", vatNumber: "123456789" } },
  waitPhase: (fn) => fn(),
  cutFromRecording: (fn) => fn(),
});

describe("the page that submitReturn leaves", () => {
  beforeEach(() => {
    state.url = PAGE_BEFORE;
    state.failsAt = null;
    stored.clear();
    loads.length = 0;
    vi.stubGlobal("sessionStorage", { removeItem: (key) => stored.delete(key) });
  });
  afterEach(() => vi.unstubAllGlobals());

  test("is the page that was open before the filing, loaded once developer mode is off", async () => {
    await executeAction(page, { action: "submitReturn" }, context());
    expect(loads).toEqual([{ url: PAGE_BEFORE, developerMode: false }]);
  });

  test("still names the period that was filed for the scenes that follow", async () => {
    const ctx = context();
    await executeAction(page, { action: "submitReturn" }, ctx);
    expect(ctx.values).toEqual({ submittedPeriodStart: "2026-01-01", submittedPeriodEnd: "2026-03-31" });
  });

  test("stays on the filing when it fails, so the failure shows", async () => {
    state.failsAt = "receipt";
    await expect(executeAction(page, { action: "submitReturn" }, context())).rejects.toThrow("no receipt");
    expect(state.url).toBe(FILING_PAGE);
  });
});
