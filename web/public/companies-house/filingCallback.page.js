// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// page-chrome.js gives window.siteText, the text in the chosen language. Without it (a test that
// stubs the chrome) the English stands.
window.siteText =
  window.siteText ||
  ((id, english, values) =>
    english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole)));

// OAuth callback handling for Companies House. Mirrors activities/submitVatCallback.html:
// same state check, same token exchange shape, same "stay on the page so the error is
// visible" behaviour on failure - only the storage keys, endpoint and state key differ.

let navigationTarget = "../";

// The page's own text, in the stored language choice.
function writePageText() {
  document.title = window.siteText("ch.callback.title", "Companies House callback - DIY Accounting Submit");
  document.querySelector("header h1").textContent = window.siteText("ch.callback.heading", "Connecting to Companies House");
  document.querySelector("header .subtitle").textContent = window.siteText(
    "ch.callback.subtitle",
    "Finishing your sign-in with Companies House",
  );
  document.getElementById("navigationBtn").textContent = window.siteText("ch.callback.return-home", "Return home");
}

writePageText();

function showConnected() {
  window.showCallbackOutcome(
    window.siteText("ch.callback.connected-heading", "Connected to Companies House"),
    window.siteText("ch.callback.connected-subtitle", "Your sign-in with Companies House is finished."),
  );
}

function showRefused() {
  window.showCallbackOutcome(
    window.siteText("ch.callback.refused-heading", "Companies House did not give access"),
    window.siteText("ch.callback.refused-subtitle", "Companies House sent you back with no authorisation. Nothing was filed."),
  );
}

function showFailed() {
  window.showCallbackOutcome(
    window.siteText("ch.callback.failed-heading", "The connection to Companies House failed"),
    window.siteText("ch.callback.failed-subtitle", "We could not finish your sign-in with Companies House. Nothing was filed."),
  );
}

// The address loses its code once the sign-in is finished, so Back from the page that filed opens this page with none.
function showNothingToFinish() {
  window.showCallbackOutcome(
    window.siteText("ch.callback.nothing-heading", "No sign-in to finish"),
    window.siteText(
      "ch.callback.nothing-subtitle",
      "This page has no Companies House sign-in to finish. The receipts of your filings are on the Receipts page.",
    ),
  );
  document.getElementById("navigationBtn").textContent = window.siteText("ch.callback.go-to-receipts", "Go to your receipts");
  navigationTarget = "../hmrc/receipt/receipts.html";
}

async function handleOAuthCallback() {
  const answer = new URLSearchParams(window.location.search);
  if (!answer.has("code") && !answer.has("error")) {
    showNothingToFinish();
    return;
  }
  const code = getValidatedAuthorisationCode();
  let succeeded = false;

  const requestedScope = sessionStorage.getItem("ch_oauth_scope");

  if (!code) {
    console.error("No valid authorisation code found in URL parameters.");
    if (new URLSearchParams(window.location.search).has("error")) showRefused();
    else showFailed();
  } else if (!requestedScope) {
    showFailed();
    showStatus(
      window.siteText("ch.callback.no-scope", "No pending Companies House authorisation scope was found. Please start the filing again."),
      "error",
    );
  } else {
    try {
      showLoading();
      window.narrateStage(window.siteText("ch.callback.exchanging", "Exchanging authorisation code for access token..."));

      const tokenResponse = await exchangeToken(code, requestedScope);

      // Companies House's token response names no scope, so the grant is recorded against
      // the scope the filing page requested: the filing page compares that exact string
      // before reusing the grant, and a grant that turns out not to cover the company is
      // rejected by the API with a 401, which starts a fresh authorise round trip.
      sessionStorage.removeItem("ch_oauth_state");
      sessionStorage.removeItem("ch_oauth_scope");
      sessionStorage.setItem("companiesHouseGrantId", tokenResponse.companiesHouseGrantId);
      sessionStorage.setItem("companiesHouseTokenExpiresAt", String(Date.now() + tokenResponse.expiresIn * 1000));
      sessionStorage.setItem("companiesHouseTokenScope", requestedScope);
      showConnected();
      succeeded = true;
    } catch (error) {
      console.error("Companies House token exchange error:", error);
      showFailed();
      window.showConnectionFailed(error.message);
    } finally {
      hideLoading();
    }
  }

  // Only carry on to the pending filing automatically when the token exchange
  // succeeded. On failure, stay on this page so the error message stays visible
  // instead of being wiped out by an immediate redirect.
  if (succeeded) {
    checkCurrentActivityAndRedirect();
  } else {
    offerReturnToActivity();
  }
}

// On failure, point the existing "Return home" button back at the pending
// filing instead, so the user can dismiss the error and retry.
function offerReturnToActivity() {
  const currentActivity = sessionStorage.getItem("currentActivity");
  const navigationBtn = document.getElementById("navigationBtn");
  if (currentActivity && navigationBtn) {
    navigationBtn.textContent = window.siteText("ch.callback.back-to-filing", "Back to Companies House filing");
    navigationTarget = currentActivity;
  }
}

function getValidatedAuthorisationCode() {
  console.log("Companies House OAuth callback handler");
  const urlParams = new URLSearchParams(window.location.search);
  const code = urlParams.get("code");
  const state = urlParams.get("state");
  const error = urlParams.get("error");

  if (error) {
    window.showCallbackError({
      error,
      reason: error,
      technicalText: window.siteText("ch.callback.oauth-error", "Companies House OAuth error: {error}", { error }),
    });
    console.error("Companies House OAuth callback handler (error exit)");
    return null;
  }

  if (code && state) {
    const storedState = sessionStorage.getItem("ch_oauth_state");

    if (state !== storedState) {
      showStatus(window.siteText("ch.callback.invalid-state", "Invalid OAuth state. Please try again."), "error");
      console.error("Companies House OAuth callback handler (invalid state exit)");
      return null;
    }

    // Clear URL parameters
    console.log("Page transition initiated: Clearing URL parameters");
    window.history.replaceState({}, document.title, window.location.pathname);

    // Continue with token exchange and submission
    console.log("Companies House OAuth callback handler (normal completion)");
    return code;
  } else {
    showStatus(window.siteText("ch.callback.no-code", "No valid authorisation code found. Please try again."), "error");
    console.error("Companies House OAuth callback handler (no code exit)");
    return null;
  }
}

async function exchangeToken(code, scope) {
  const url = `/api/v1/companies-house/token`;
  const redirectUri = await window.authUrlBuilder.companiesHouseRedirectUri();
  const body = JSON.stringify({ code, scope, redirectUri });
  console.log(`Exchanging Companies House token. Remote call initiated: POST ${url}`);

  // Cognito idToken identifies the authenticated web user for the token exchange audit,
  // the same way activities/submitVatCallback.html authenticates its HMRC token exchange.
  const response = await window.fetchWithIdToken(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  if (!response.ok) {
    const message = `Failed to exchange Companies House token. Remote call failed: POST ${url} - Status: ${response.status} ${response.statusText}`;
    console.error(message);
    throw new Error(message);
  }

  const responseJson = await response.json();
  if (!responseJson.companiesHouseGrantId) {
    const message = `Failed to exchange Companies House token. Remote call response did not include companiesHouseGrantId: POST ${url} - Status: ${response.status} ${response.statusText}`;
    console.error(message);
    throw new Error(message);
  }
  if (!Number.isFinite(responseJson.expiresIn)) {
    const message = `Failed to exchange Companies House token. Remote call response did not include a numeric expiresIn: POST ${url} - Status: ${response.status} ${response.statusText}`;
    console.error(message);
    throw new Error(message);
  }

  console.log(`Exchanged Companies House token. Remote call completed successfully: POST ${url}`);
  return responseJson;
}

function checkCurrentActivityAndRedirect() {
  const currentActivity = sessionStorage.getItem("currentActivity");
  if (currentActivity) {
    console.log("Current activity found:", currentActivity);
    window.location.href = currentActivity;
  } else {
    console.log("No current activity found, staying on current page");
  }
}

document.getElementById("navigationBtn").addEventListener("click", () => {
  window.location.href = navigationTarget;
});

// Wait for submit.js module to be ready before running the callback handler
if (window.__submitReady__) {
  handleOAuthCallback();
} else {
  document.addEventListener("submit-ready", handleOAuthCallback, { once: true });
}
