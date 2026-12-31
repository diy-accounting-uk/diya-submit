// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/video/readBeforeLeaving.test.js
//
// An authorisation ends on a page of the app that its caption and headline do not describe, so the
// action offers its context the moment to read them out while its own pages are still up.

import { describe, test, expect, vi, beforeEach } from "vitest";

const { order, step, companiesHouse } = vi.hoisted(() => {
  const calls = [];
  return { order: calls, step: (name) => async () => void calls.push(name), companiesHouse: { asksForCode: true } };
});

vi.mock("../../../scripts/lib/video/behaviourSteps.js", () => ({
  refuseCookiesHmrc: step("cookies refused"),
  goToHmrcAuth: step("continue"),
  initHmrcAuth: step("sign-in choice"),
  fillInHmrcAuth: step("credentials"),
  submitHmrcAuth: step("sign in"),
  grantPermissionHmrcAuth: step("grant"),
  resolveCompaniesHouseSignInCredentials: () => ({}),
  authoriseWithCompaniesHouse: async (page, credentials, screenshots, { waiting, onCompanyAuthCodePage }) => {
    order.push("sign-in");
    await waiting(async () => order.push("wait"));
    if (companiesHouse.asksForCode) await onCompanyAuthCodePage();
    order.push("code");
  },
  loginWithCognitoOrMockAuth: step("login"),
  verifyLoggedInStatus: step("logged in"),
}));

import { executeAction } from "../../../scripts/lib/video/actions.js";
import { headline } from "../../../scripts/lib/video/overlay.js";

const page = { waitForURL: async () => {}, url: () => "https://hmrc.example/" };
const context = (readBeforeLeaving, authProvider = "mock") => ({
  baseUrl: "http://localhost:3000",
  sceneId: "authorise",
  stepIndex: 0,
  timeoutMs: 1000,
  values: {},
  journey: { hmrcUser: { username: "user", password: "pass" }, authProvider },
  waitPhase: (fn) => fn(),
  cutFromRecording: async (fn) => {
    order.push("recording stops");
    await fn();
    order.push("recording runs");
  },
  readBeforeLeaving,
});

describe("readBeforeLeaving", () => {
  beforeEach(() => order.splice(0));

  test("runs on HMRC's grant page, before the grant returns to the app", async () => {
    await executeAction(page, { action: "hmrcAuthorise" }, context(step("read")));
    expect(order).toEqual([
      "recording stops",
      "cookies refused",
      "recording runs",
      "continue",
      "sign-in choice",
      "credentials",
      "sign in",
      "read",
      "grant",
    ]);
  });

  test("runs before a sign-in", async () => {
    await executeAction(page, { action: "login" }, context(step("read")));
    expect(order).toEqual(["read", "recording stops", "login", "logged in", "recording runs"]);
  });

  test("runs on the page that asks for the company's authentication code, before the code is typed, and times the waits", async () => {
    const waitPhase = vi.fn((fn) => fn());
    await executeAction(page, { action: "companiesHouseAuthorise", caption: "The code." }, { ...context(step("read")), waitPhase });
    expect(order).toEqual(["sign-in", "wait", "read", "code"]);
    expect(waitPhase).toHaveBeenCalledTimes(2);
  });

  test("fails a step whose words belong to a page that Companies House never showed", async () => {
    companiesHouse.asksForCode = false;
    const run = executeAction(page, { action: "companiesHouseAuthorise", caption: "The code." }, context(step("read")));
    await expect(run).rejects.toThrow(/never asked for the company's authentication code/);
    companiesHouse.asksForCode = true;
  });

  test("leaves the simulator's identity provider out of the recording, with no wait to show", async () => {
    const result = await executeAction(page, { action: "login" }, context(null, "simulator"));
    expect(order).toEqual(["recording stops", "login", "logged in", "recording runs"]);
    expect(result.waitMs).toBe(0);
  });

  test("records the sign-in of a real identity provider", async () => {
    await executeAction(page, { action: "login" }, context(null, "cognito-native"));
    expect(order).toEqual(["login", "logged in"]);
  });

  const pageWithTarget = () => {
    const locator = {
      count: async () => 1,
      isVisible: async () => true,
      first: () => locator,
      waitFor: async () => {},
      scrollIntoViewIfNeeded: async () => {},
      boundingBox: async () => ({ x: 900, y: 500, width: 200, height: 40 }),
      evaluate: async () => ({ left: 900, top: 500, width: 200, height: 40 }),
      click: step("press"),
      setInputFiles: step("drop"),
    };
    return {
      url: () => "http://localhost:3000/",
      locator: () => locator,
      evaluate: async () => null,
      viewportSize: () => ({ width: 1920, height: 1080 }),
      mouse: { move: async () => {} },
    };
  };

  test.each([
    [{ action: "click", target: "#fileBtn" }, "press"],
    [{ action: "dropFile", target: "#drop", file: "package.json" }, "drop"],
  ])("runs before the page changes under the headline: %o", async (sceneStep, change) => {
    await executeAction(pageWithTarget(), sceneStep, { ...context(step("read")), pacing: {}, onTargetRect: step("headline") });
    expect(order).toEqual(["headline", "read", change]);
  });

  test("an off-camera step has nothing to read", async () => {
    await executeAction(page, { action: "hmrcAuthorise" }, context(null));
    expect(order.at(-1)).toBe("grant");
  });
});

describe("a headline with no target", () => {
  const readsAllText = async (viewport) => {
    order.splice(0);
    const evaluate = vi.fn().mockImplementation(async (fn, args) => {
      order.push("evaluate");
      return typeof args === "boolean" ? [] : args;
    });
    await headline({ evaluate, waitForLoadState: async (state) => void order.push(state) }, "Grant HMRC access", null, null, viewport);
    return evaluate.mock.calls.map(([, args]) => args).find((args) => typeof args === "boolean");
  };

  test("keeps off all the page's text in a landscape frame", async () => {
    expect(await readsAllText({ width: 1920, height: 1080 })).toBe(true);
  });

  test("keeps off the h1 alone in a portrait frame, which has no margin beside the text", async () => {
    expect(await readsAllText({ width: 360, height: 640 })).toBe(false);
  });

  test("reads the text of a page only once the page is parsed", async () => {
    await readsAllText({ width: 1920, height: 1080 });
    expect(order[0]).toBe("domcontentloaded");
  });
});
