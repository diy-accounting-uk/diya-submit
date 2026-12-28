// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/browser-tests/hmrcSignInReturn.js
// A page sends a request that waited for HMRC's sign-in only on the return from the sign-in that the request started.
// These put a test's page on that return.

const SIGN_IN_STATE = "state-of-this-sign-in";

/** What the page and the callback leave once the sign-in for the request under key has finished. It runs in the page. */
export function markSignInFinished([key, state]) {
  sessionStorage.setItem("hmrcRequestWaiting", JSON.stringify({ key, state }));
  sessionStorage.setItem("hmrcSignInFinished", JSON.stringify({ state, finishedAt: Date.now() }));
}

export const finishedSignInFor = (key) => [key, SIGN_IN_STATE];

/** Marks the sign-in finished for the request that a test's session holds, each time the page opens. */
export async function openOnReturnFor(page, session) {
  const key = Object.keys(session).find((name) => name.startsWith("pending") || name === "submission_data");
  if (key) await page.addInitScript(markSignInFinished, finishedSignInFor(key));
}

/** Finishes the sign-in that the page started, as the callback page does once HMRC has sent the person back. */
export function finishSignIn(page) {
  return page.evaluate(() => {
    const { state } = JSON.parse(sessionStorage.getItem("hmrcRequestWaiting"));
    sessionStorage.setItem("hmrcSignInFinished", JSON.stringify({ state, finishedAt: Date.now() }));
  });
}
