// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/sign-in-failure.js
// What a sign-in callback page says when the sign-in has not worked: the heading, the reason, and a
// link to the sign-in page in place of the button to the home page. Loaded after callback-outcome.js.

function showSignInNotFinished() {
  window.showCallbackOutcome(
    window.siteText("login.callback-failed-heading", "We could not sign you in"),
    window.siteText("login.callback-failed-subtitle", "Your sign-in is not finished."),
  );
  const signIn = document.createElement("a");
  signIn.id = "signInAgain";
  signIn.className = "btn";
  signIn.href = window.signInHref("/auth/login.html");
  signIn.textContent = window.siteText("widget.sign-in-again", "Sign in again");
  document.getElementById("homeBtn").replaceWith(signIn);
}

/**
 * @param {string} reason
 */
window.showSignInFailure = function (reason) {
  showSignInNotFinished();
  window.showStatus(reason, "error");
};

/**
 * What a sign-in callback page says when the sign-in service sent an error in place of a code.
 * @param {string|null} error - the service's code
 * @param {string|null} description - the service's own words for it
 */
window.showSignInRefusal = function (error, description) {
  showSignInNotFinished();
  const reason = description || error;
  const technicalText = window.siteText("login.callback-auth-error", "Authentication error: {reason}", { reason });
  window.showCallbackError({ error, reason, technicalText });
};
