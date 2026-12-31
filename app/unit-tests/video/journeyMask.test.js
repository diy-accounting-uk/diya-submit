// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// @vitest-environment happy-dom
// app/unit-tests/video/journeyMask.test.js

import { describe, test, expect, afterEach, vi } from "vitest";
import { CREDENTIAL_FIELDS, ONE_TIME_CODE_FIELDS, credentialFieldMaskInitScript } from "../../../scripts/lib/video/journey.js";

// The attributes below are the ones web/public/hmrc/vat/submitVat.html gives its whole-number
// boxes, and the ones the behaviour tests' TOTP step waits on for the hosted page's code input.
const VAT_BOX =
  '<input type="text" id="totalValueSalesExVAT" name="totalValueSalesExVAT" required value="" inputmode="numeric" autocomplete="off" />';
const CODE_INPUT = '<input type="text" name="totpCode" inputmode="numeric" autocomplete="off" />';

function useOrigin(origin) {
  Object.defineProperty(globalThis, "location", { value: { origin }, configurable: true, writable: true });
}

// Runs the init script and returns the DOMContentLoaded handler it registered, so a test applies
// the mask once and no listener or observer outlives it.
function runInitScript(origin) {
  useOrigin(origin);
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
    },
  );
  const listen = vi.spyOn(document, "addEventListener");
  credentialFieldMaskInitScript({ selectors: CREDENTIAL_FIELDS, appOrigin: "https://app.example.test" });
  const handler = listen.mock.calls.find(([type]) => type === "DOMContentLoaded")?.[1];
  listen.mockRestore();
  return handler;
}

// GOV.UK One Login's "Enter your email address" field.
const ONE_LOGIN_EMAIL =
  '<label for="email">Email address</label><input class="govuk-input" id="email" name="email" type="email" spellcheck="false" autocomplete="email" />';
const IDENTITY_PROVIDER = "https://auth.example.test";
const isMasked = (selector) => document.querySelector(selector).style.getPropertyValue("color") === "transparent";

describe("sign-in address mask", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  test("masks One Login's address field while it is still empty", () => {
    document.body.innerHTML = ONE_LOGIN_EMAIL;
    runInitScript(IDENTITY_PROVIDER)();
    expect(document.querySelector("#email").value).toBe("");
    expect(isMasked("#email")).toBe(true);
    expect(isMasked("label")).toBe(false);
  });

  test("masks a page that prints the address back, and only the element that holds it", () => {
    document.body.innerHTML =
      '<header><p id="who">Signed in as <strong>person@example.com</strong></p><a id="out" href="/">Sign out</a></header>' +
      '<p id="split"><span>person</span><wbr /><span>@example.com</span></p><p id="other">Enter your password</p>';
    runInitScript(IDENTITY_PROVIDER)();
    for (const selector of ["#who strong", "#split", "#split span"]) expect(isMasked(selector), selector).toBe(true);
    for (const selector of ["#who", "#out", "#other", "header"]) expect(isMasked(selector), selector).toBe(false);
  });

  test("masks a field of another name as soon as it holds an address", () => {
    document.body.innerHTML = '<input type="text" id="account" value="person@example.com" /><input type="text" id="town" value="Leeds" />';
    runInitScript(IDENTITY_PROVIDER)();
    expect(isMasked("#account")).toBe(true);
    expect(isMasked("#town")).toBe(false);
  });

  test("leaves the test account's address readable on the app's own pages", () => {
    document.body.innerHTML = `${ONE_LOGIN_EMAIL}<p id="who">person@example.com</p>`;
    expect(runInitScript("https://app.example.test")).toBeUndefined();
    expect(isMasked("#email")).toBe(false);
    expect(isMasked("#who")).toBe(false);
  });
});

describe("one-time code mask", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  test("the selector matches the code input and a numeric text input alike", () => {
    document.body.innerHTML = CODE_INPUT + VAT_BOX;
    expect(document.querySelectorAll(ONE_TIME_CODE_FIELDS)).toHaveLength(2);
  });

  test("masks the code input on the identity provider's origin", () => {
    document.body.innerHTML = CODE_INPUT;
    runInitScript("https://auth.example.test")();
    expect(document.querySelector("input").style.getPropertyValue("color")).toBe("transparent");
  });

  test("leaves the VAT form's numeric boxes clear on the app's origin", () => {
    document.body.innerHTML = VAT_BOX;
    expect(runInitScript("https://app.example.test")).toBeUndefined();
    expect(document.querySelector("input").style.getPropertyValue("color")).toBe("");
  });
});
