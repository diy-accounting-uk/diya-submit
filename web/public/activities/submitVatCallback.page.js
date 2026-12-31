// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// page-chrome.js gives the text in the reader's language; without it (in a unit test) the English stands.
const siteText = (id, english, values) =>
  window.siteText
    ? window.siteText(id, english, values)
    : english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));

const inWelsh = () => window.siteLanguage?.chrome() === "cy";

// The page's address is registered with HMRC, so it has no Welsh copy: its static text is written here.
document.title = siteText("widget.callback-hmrc-title", "Connecting to HMRC - DIY Accounting Submit");
document.querySelector("header h1").textContent = siteText("widget.callback-hmrc-heading", "Connecting to HMRC");
document.querySelector("header .subtitle").textContent = siteText(
  "widget.callback-hmrc-subtitle",
  "We are finishing your HMRC authorisation.",
);
document.querySelector(".auth-panel p").textContent = siteText(
  "widget.callback-hmrc-note",
  "This page sends you on when HMRC has confirmed your authorisation. If nothing happens, go back.",
);
document.getElementById("navigationBtn").textContent = siteText("widget.callback-home", "Go to the home page");

function showGranted() {
  window.showCallbackOutcome(
    siteText("widget.callback-granted-heading", "Connected to HMRC"),
    siteText("widget.callback-granted-subtitle", "Your HMRC authorisation is finished."),
  );
}

function showRefused() {
  window.showCallbackOutcome(
    siteText("widget.callback-refused-heading", "HMRC did not give access"),
    siteText("widget.callback-refused-subtitle", "HMRC sent you back with no authorisation."),
  );
}

function showFailed() {
  window.showCallbackOutcome(
    siteText("widget.callback-failed-heading", "The connection to HMRC failed"),
    siteText("widget.callback-failed-subtitle", "We could not finish your HMRC authorisation."),
  );
}

const RECEIPTS = "/hmrc/receipt/receipts.html";

function showNothingLeft() {
  window.showCallbackOutcome(
    siteText("widget.callback-nothing-left-heading", "This page has nothing left to do"),
    siteText("widget.callback-nothing-left-subtitle", "It finishes a sign-in to HMRC, and no sign-in is waiting for it."),
  );
  const receipts = document.createElement("a");
  receipts.href = activityInChosenLanguage(RECEIPTS);
  receipts.textContent = siteText("vat.failure-receipts", "See your receipts");
  const note = document.createElement("p");
  note.append(
    siteText("widget.callback-nothing-left-note", "If you filed a return, your receipts show whether HMRC has it."),
    " ",
    receipts,
  );
  document.getElementById("navigationBtn").before(note);
}

// OAuth callback handling

// A state that starts "mcp." belongs to a grant an MCP tool started: the code goes to the MCP
// grant route, which stores HMRC's tokens server side. This page keeps no token and needs no
// sign-in for that branch.
const MCP_STATE_PREFIX = "mcp.";

// The practice page starts its own agent grant and keeps the grant id here. When the state's grant
// id matches, the callback belongs to the practice page and returns there.
const PRACTICE_RETURN_DELAY_MS = 1200;

function isPracticeGrant(state) {
  const grantId = state.split(".")[1];
  try {
    return Boolean(grantId) && sessionStorage.getItem("practiceHmrcGrantId") === grantId;
  } catch {
    return false;
  }
}

function mcpGrantState() {
  const state = new URLSearchParams(window.location.search).get("state");
  return state && state.startsWith(MCP_STATE_PREFIX) ? state : null;
}

async function handleMcpGrantCallback(state) {
  const urlParams = new URLSearchParams(window.location.search);
  const code = urlParams.get("code");
  const error = urlParams.get("error");
  window.history.replaceState({}, document.title, window.location.pathname);
  if (error || !code) {
    showRefused();
    const refusedText = (reason) =>
      siteText("widget.callback-access-refused", "HMRC did not grant access ({reason}). Ask the chat for a new HMRC link.", { reason });
    if (error) {
      window.showCallbackError({
        error,
        reason: error,
        technicalText: refusedText(error),
        nextStep: siteText("widget.callback-ask-chat-new-link", "Ask the chat for a new HMRC link."),
      });
    } else showStatus(refusedText(siteText("widget.callback-no-code-reason", "no authorisation code")), "error");
    return;
  }
  try {
    showLoading();
    const response = await fetch("/api/v1/mcp/hmrc-grants/callback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, state }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      showFailed();
      const askAgain = (reason) => siteText("widget.callback-ask-chat", "{reason}. Ask the chat for a new HMRC link.", { reason });
      const notSaved = siteText("widget.callback-not-saved-status", "HMRC access could not be saved (HTTP {status})", {
        status: response.status,
      });
      if (body.message) window.showErrorWithEnglishReason(askAgain(body.message), body.message);
      else showStatus(askAgain(notSaved), "error");
      return;
    }
    showGranted();
    if (isPracticeGrant(state)) {
      showStatus(siteText("widget.callback-agent-connected", "Connected to HMRC as an agent."), "success");
      setTimeout(() => window.location.replace("../practice.html"), PRACTICE_RETURN_DELAY_MS);
      return;
    }
    showStatus(siteText("widget.callback-access-granted", "HMRC access granted. Go back to your chat to carry on."), "success");
  } catch (fetchError) {
    showFailed();
    window.showErrorWithEnglishReason(
      siteText("widget.callback-not-saved", "HMRC access could not be saved: {reason}. Ask the chat for a new HMRC link.", {
        reason: fetchError.message,
      }),
      fetchError.message,
    );
  } finally {
    hideLoading();
  }
}

// The form that this return from HMRC is for. Submit's own sign-in can open while the code is exchanged: it clears
// currentActivity, and it comes back to this page, whose address has no code any more.
const RETURN_ACTIVITY_KEY = "hmrcReturnActivity";

function keepReturnActivity() {
  const currentActivity = sessionStorage.getItem("currentActivity");
  if (currentActivity) sessionStorage.setItem(RETURN_ACTIVITY_KEY, currentActivity);
}

// HMRC sends a code or an error, each with the state, so an address with none of them is not a return from HMRC.
function isReturnFromHmrc() {
  const urlParams = new URLSearchParams(window.location.search);
  return ["code", "error", "state"].some((name) => urlParams.has(name));
}

// The form says what became of the request that waited, and sends nothing by itself.
function leaveWithNoAnswer() {
  const activity = sessionStorage.getItem("currentActivity") || sessionStorage.getItem(RETURN_ACTIVITY_KEY);
  sessionStorage.removeItem(RETURN_ACTIVITY_KEY);
  if (activity) window.location.replace(activityInChosenLanguage(activity));
  else showNothingLeft();
}

async function exchangeCodeAndResume() {
  const mcpState = mcpGrantState();
  if (mcpState) {
    await handleMcpGrantCallback(mcpState);
    return;
  }
  if (!isReturnFromHmrc()) {
    leaveWithNoAnswer();
    return;
  }
  const code = getValidatedAuthorisationCode();
  let succeeded = false;

  if (!code) {
    console.error("No valid authorisation code found in URL parameters.");
    if (new URLSearchParams(window.location.search).has("error")) showRefused();
    else showFailed();
  } else {
    try {
      showLoading();
      window.narrateStage(siteText("widget.callback-exchanging", "Exchanging authorisation code for access token..."));

      // Exchange code for access token
      keepReturnActivity();
      const grantId = await exchangeToken(code);
      sessionStorage.removeItem(RETURN_ACTIVITY_KEY);

      showGranted();
      showStatus(siteText("widget.callback-complete", "HMRC sign-in complete..."), "info");

      // Clean up session storage
      window.hmrcScopeCheck.signInFinished(sessionStorage.getItem("oauth_state"));
      sessionStorage.removeItem("oauth_state");
      sessionStorage.setItem("hmrcGrantId", grantId);
      succeeded = true;
    } catch (error) {
      console.error("Submission error:", error);
      showFailed();
      window.showConnectionFailed(error.message);
    } finally {
      hideLoading();
    }
  }

  // Only carry on to the pending activity automatically when the token exchange
  // succeeded. On failure, stay on this page so the error message stays visible
  // instead of being wiped out by an immediate redirect.
  if (succeeded) {
    checkCurrentActivityAndRedirect();
  } else {
    offerReturnToActivity();
  }
}

// On failure, point the existing "Return home" button back at the pending
// activity instead, so the user can dismiss the error and retry.
let navigationTarget = "../";
document.getElementById("navigationBtn").addEventListener("click", () => {
  window.location.href = navigationTarget;
});

const UPPERCASE_WORDS = new Set(["vat", "itsa", "nino", "hmrc", "bsas", "uk"]);

// The name of the activity the pending request was for, from the page it was stored on:
// "/hmrc/vat/vatObligations.html" is "VAT obligations". It is English, so the Welsh text does not use it.
function pendingActivityName() {
  const currentActivity = sessionStorage.getItem("currentActivity");
  const fileName = currentActivity
    ? currentActivity
        .split("?")[0]
        .split("/")
        .pop()
        .replace(/\.html$/, "")
    : "";
  if (!fileName) return "HMRC";
  return fileName
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(" ")
    .map((word) => (UPPERCASE_WORDS.has(word.toLowerCase()) ? word.toUpperCase() : word.toLowerCase()))
    .join(" ");
}

function offerReturnToActivity() {
  const currentActivity = sessionStorage.getItem("currentActivity");
  const navigationBtn = document.getElementById("navigationBtn");
  if (currentActivity && navigationBtn) {
    navigationBtn.textContent = inWelsh()
      ? siteText("widget.callback-back-to-activity", "Back to your activity")
      : `Back to ${pendingActivityName()}`;
    navigationTarget = currentActivity;
  }
}

function getValidatedAuthorisationCode() {
  console.log("OAuth callback handler");
  const urlParams = new URLSearchParams(window.location.search);
  const code = urlParams.get("code");
  const state = urlParams.get("state");
  const error = urlParams.get("error");

  if (error) {
    window.showCallbackError({
      error,
      reason: error,
      technicalText: siteText("widget.callback-oauth-error", "OAuth error: {error}", { error }),
    });
    console.error("OAuth callback handler (error exit)");
    return null;
  }

  if (code && state) {
    const storedState = sessionStorage.getItem("oauth_state");

    if (state !== storedState) {
      showStatus(siteText("widget.callback-bad-state", "Invalid OAuth state. Please try again."), "error");
      console.error("OAuth callback handler (invalid state exit)");
      return null;
    }

    // Clear URL parameters
    console.log("Page transition initiated: Clearing URL parameters");
    window.history.replaceState({}, document.title, window.location.pathname);

    // Continue with token exchange and submission
    console.log("OAuth callback handler (normal completion)");
    return code;
  } else {
    showStatus(siteText("widget.callback-no-code", "No valid authorisation code found. Please try again."), "error");
    console.error("OAuth callback handler (no code exit)");
    return null;
  }
}

async function exchangeToken(code) {
  const url = `/api/v1/hmrc/token`;
  const redirectUri = await window.authUrlBuilder.hmrcRedirectUri();
  const body = JSON.stringify({ code, redirectUri });

  const requestHeaders = {
    "Content-Type": "application/json",
  };

  // Get hmrcAccount from sessionStorage if available
  const hmrcAccount = sessionStorage.getItem("hmrcAccount");
  if (hmrcAccount) {
    requestHeaders["hmrcAccount"] = hmrcAccount;
  }

  // Include Cognito idToken so backend can associate the HMRC OAuth audit with the authenticated web user
  const response = await window.fetchWithIdToken(url, {
    method: "POST",
    headers: requestHeaders,
    body,
  });
  if (!response.ok) {
    let hmrcErrorDescription = "";
    try {
      const errorJson = await response.json();
      if (errorJson.error_description) {
        hmrcErrorDescription = ` - ${errorJson.error_description}`;
      }
    } catch {
      // Error body wasn't JSON; fall back to the generic message below.
    }
    const message = `Failed to exchange token. Remote call failed: POST ${url} - Status: ${response.status} ${response.statusText}${hmrcErrorDescription}`;
    console.error(message);
    throw new Error(message);
  }

  const responseJson = await response.json();
  const grantId = responseJson.hmrcGrantId;
  if (!grantId) {
    const message = `Failed to exchange token. Remote call response did not include hmrcGrantId: POST ${url} - Status: ${response.status} ${response.statusText} - Body: ${JSON.stringify(responseJson)}`;
    console.error(message);
    throw new Error(message);
  }

  // Store the granted scope so pages can check before reusing the token
  if (responseJson.scope) {
    sessionStorage.setItem("hmrcTokenScope", responseJson.scope);
    console.log("Stored HMRC token scope:", responseJson.scope);
  }

  console.log(`Exchanged token. Remote call completed successfully: POST ${url}`);
  return grantId;
}

// The page the request started on, or its Welsh copy when the reader's choice is Welsh. HMRC
// returns to the one registered callback address, so this page reads the stored choice.
function activityInChosenLanguage(activity) {
  if (!inWelsh() || activity.startsWith("/cy/")) return activity;
  const cut = activity.search(/[?#]/);
  const path = cut === -1 ? activity : activity.slice(0, cut);
  const copies = window.WELSH_COPIES || [];
  return copies.includes(path.replace(/^\//, "")) ? `/cy${path}${cut === -1 ? "" : activity.slice(cut)}` : activity;
}

function checkCurrentActivityAndRedirect() {
  const currentActivity = sessionStorage.getItem("currentActivity");
  if (currentActivity) {
    console.log("Current activity found:", currentActivity);
    // Not kept in the history: Back would open this page again with no code, which reads as a failure of what has gone.
    window.location.replace(activityInChosenLanguage(currentActivity));
  } else {
    console.log("No current activity found, staying on current page");
  }
}

// One exchange of the code at a time: a second run while the first is in flight does nothing.
const handleOAuthCallback = window.guardOnce(exchangeCodeAndResume);

// Wait for submit.js module to be ready before running the callback handler
if (window.__submitReady__) {
  handleOAuthCallback();
} else {
  document.addEventListener("submit-ready", handleOAuthCallback, { once: true });
}
