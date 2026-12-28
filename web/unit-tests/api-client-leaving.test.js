// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/unit-tests/api-client-leaving.test.js
// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ isRedirectStarted: false, isRefused: false }));

vi.mock("../public/lib/services/auth-service.js", () => ({
  ensureSession: vi.fn(async () => null),
  isSignInRedirectStarted: () => session.isRedirectStarted,
  isSignInRefused: () => session.isRefused,
  sendToSignIn: vi.fn(),
  setSignInRefused: vi.fn(),
}));

import { authorizedFetch } from "../public/lib/services/api-client.js";
import { sendToSignIn } from "../public/lib/services/auth-service.js";
import { noteUntilAnswered } from "../public/lib/services/hmrc-write.js";

const note = () => sessionStorage.getItem("hmrcWriteOnItsWay");
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("a write to HMRC that does not go because the page is on its way to sign in", () => {
  beforeEach(() => {
    sessionStorage.clear();
    global.fetch = vi.fn();
  });

  it.each([
    ["the page is already leaving", { isRedirectStarted: true, isRefused: false }],
    ["a refused sign-in cannot be refreshed", { isRedirectStarted: false, isRefused: true }],
  ])("takes its note away when %s, and gives the page no answer", async (_, state) => {
    Object.assign(session, state);
    const answered = vi.fn();
    noteUntilAnswered(undefined, () => authorizedFetch("/api/v1/hmrc/vat/return", { method: "POST" })).then(answered, answered);
    await settle();
    expect(fetch).not.toHaveBeenCalled();
    expect(answered).not.toHaveBeenCalled();
    expect(note()).toBeNull();
  });

  it("takes the note of a write that Submit refused away before the page leaves", async () => {
    Object.assign(session, { isRedirectStarted: false, isRefused: false });
    fetch.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    let noteAtLeaving;
    sendToSignIn.mockImplementationOnce(() => (noteAtLeaving = note()));
    noteUntilAnswered(undefined, async () => {
      await authorizedFetch("/api/v1/hmrc/vat/return", { method: "POST" });
      return new Promise(() => {});
    });
    await settle();
    expect(sendToSignIn).toHaveBeenCalled();
    expect(noteAtLeaving).toBeNull();
  });

  it("leaves the note when Submit took the write and a poll for its answer was refused", async () => {
    Object.assign(session, { isRedirectStarted: false, isRefused: false });
    vi.spyOn(console, "log").mockImplementation(() => {});
    fetch.mockResolvedValueOnce(new Response("{}", { status: 202, headers: { "x-request-id": "r-1" } }));
    fetch.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    sendToSignIn.mockClear();
    noteUntilAnswered(undefined, async () => {
      await authorizedFetch("/api/v1/hmrc/vat/return", { method: "POST" });
      return new Promise(() => {});
    });
    await vi.waitFor(() => expect(sendToSignIn).toHaveBeenCalled(), { timeout: 4000 });
    expect(note()).not.toBeNull();
  });

  it.each([
    ["a read from HMRC", "/api/v1/hmrc/vat/obligation", {}],
    ["a write that is not HMRC's", "/api/v1/pass", { method: "POST" }],
  ])("leaves the note of a write already on its way when %s does not go", async (_, url, init) => {
    Object.assign(session, { isRedirectStarted: true, isRefused: false });
    noteUntilAnswered(undefined, () => new Promise(() => {}));
    authorizedFetch(url, init);
    await settle();
    expect(note()).not.toBeNull();
  });
});
