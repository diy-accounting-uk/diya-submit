// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/hmrc-scope-check.js
// Client-side utility for HMRC OAuth scope enforcement.
// Reads hmrcScopesRequired from the catalogue and checks whether the stored
// HMRC token scope (in sessionStorage) satisfies the current page's needs.
// It also holds the request that waits for an HMRC sign-in: only the return from the sign-in
// that the request started lets the page send it, once and soon after.

(function () {
  "use strict";

  let catalogCache = null;
  let catalogPromise = null;

  async function fetchCatalog() {
    if (catalogCache) return catalogCache;
    if (catalogPromise) return catalogPromise;

    catalogPromise = (async () => {
      try {
        const text = await (await import("/lib/services/catalog-service.js")).fetchCatalogText();
        if (window.TOML) {
          catalogCache = window.TOML.parse(text);
        }
      } catch (err) {
        console.warn("hmrc-scope-check: Failed to fetch catalog:", err);
      }
      return catalogCache;
    })();

    return catalogPromise;
  }

  function findActivityByPath(catalog, pagePath) {
    if (!catalog?.activities) return null;
    const normalizedPath = pagePath.replace(/^\//, "").split("?")[0];

    for (const activity of catalog.activities) {
      const paths = activity.paths || (activity.path ? [activity.path] : []);
      for (const p of paths) {
        if (p.startsWith("^")) {
          try {
            const regex = new RegExp(p);
            if (regex.test(normalizedPath) || regex.test("/" + normalizedPath)) return activity;
          } catch {
            // skip invalid regex pattern from catalogue
          }
        } else {
          const norm = p.replace(/^\//, "");
          if (normalizedPath === norm || normalizedPath.endsWith("/" + norm)) return activity;
        }
      }
    }
    return null;
  }

  /**
   * Get the HMRC scopes required by the current page's activity.
   * @param {string} [pagePath] - Override path (defaults to window.location.pathname)
   * @returns {Promise<string[]>} Array of required scope strings, e.g. ["write:vat", "read:vat"]
   */
  async function getRequiredScopes(pagePath) {
    const catalog = await fetchCatalog();
    if (!catalog) return [];
    const activity = findActivityByPath(catalog, pagePath || window.location.pathname);
    return activity?.hmrcScopesRequired || [];
  }

  /**
   * Find an activity in the catalogue by its id.
   * @param {string} activityId
   * @returns {Promise<object|null>} The activity, or null when the catalogue could not be read or has no such activity
   */
  async function getActivityById(activityId) {
    const catalog = await fetchCatalog();
    return catalog?.activities?.find((activity) => activity.id === activityId) || null;
  }

  /**
   * Check whether the stored HMRC token scope satisfies the required scopes.
   * @param {string[]} requiredScopes - Scopes the current activity needs
   * @returns {boolean} true if the stored scope covers all required scopes
   */
  function hasRequiredScopes(requiredScopes) {
    if (!requiredScopes || requiredScopes.length === 0) return true;
    const storedScope = sessionStorage.getItem("hmrcTokenScope") || "";
    const grantedScopes = storedScope.split(/\s+/).filter(Boolean);
    return requiredScopes.every(function (s) {
      return grantedScopes.includes(s);
    });
  }

  /**
   * Build the OAuth scope string from the catalogue for the current page.
   * @param {string} [pagePath] - Override path (defaults to window.location.pathname)
   * @returns {Promise<string>} Space-separated scope string, e.g. "write:vat read:vat"
   */
  async function getOAuthScopeString(pagePath) {
    const scopes = await getRequiredScopes(pagePath);
    return scopes.length > 0 ? scopes.join(" ") : "read:vat";
  }

  /**
   * Check if the current HMRC token is usable for this page's activity.
   * Returns true if there is a token AND it has sufficient scope.
   * @param {string} [pagePath] - Override path
   * @returns {Promise<boolean>}
   */
  async function isTokenSufficient(pagePath) {
    if (!storedGrantId()) return false;
    const required = await getRequiredScopes(pagePath);
    return hasRequiredScopes(required);
  }

  /**
   * The id of the HMRC grant the page holds, or null when there is none.
   * @returns {string|null}
   */
  function storedGrantId() {
    return sessionStorage.getItem("hmrcGrantId") || null;
  }

  /**
   * The request headers that name the HMRC grant the page holds.
   * @returns {Object<string,string>} {"x-mcp-hmrc-grant": id}, or an empty object when there is no grant
   */
  function grantHeaders() {
    const grantId = storedGrantId();
    return grantId ? { "x-mcp-hmrc-grant": grantId } : {};
  }

  /**
   * Clear the stored HMRC token and scope (e.g. when re-authorization is needed).
   */
  function clearHmrcToken() {
    sessionStorage.removeItem("hmrcGrantId");
    sessionStorage.removeItem("hmrcTokenScope");
  }

  // The one request that waits, {key, state, person}: where the page keeps it, the state of the sign-in it started, and who
  // was signed in to Submit.
  const WAITING_KEY = "hmrcRequestWaiting";
  // The sign-in that the callback page finished last, {state, finishedAt}. auth/login.page.js removes it.
  const FINISHED_KEY = "hmrcSignInFinished";
  const LONGEST_RETURN_MS = 2 * 60 * 1000;
  // The return is as late as the page was opened, however long the page then takes to start.
  const openedAt = Date.now();

  function readKept(key) {
    return JSON.parse(sessionStorage.getItem(key) || "null");
  }

  /** @returns {string|undefined} the id of the person signed in to Submit in this browser */
  function signedInPerson() {
    return JSON.parse(localStorage.getItem("userInfo") || "null")?.sub;
  }

  const TAB_PERSON_KEY = "hmrcTabPerson";
  const CARRIED_PREFIX = "carried";

  // The HMRC permission and the identifiers that lib/carried-identifiers.js keeps for the tab are of the person who gave
  // them. Submit's session can end without a sign-out, and another person can then sign in here.
  function forgetEarlierPerson() {
    const person = signedInPerson();
    if (!person) return;
    const earlier = sessionStorage.getItem(TAB_PERSON_KEY);
    if (earlier && earlier !== person) {
      clearHmrcToken();
      for (const key of Object.keys(sessionStorage)) if (key.startsWith(CARRIED_PREFIX)) sessionStorage.removeItem(key);
    }
    sessionStorage.setItem(TAB_PERSON_KEY, person);
  }

  try {
    forgetEarlierPerson();
  } catch (error) {
    // Storage can be refused, or full. The server refuses a permission that is not the signed-in person's.
    console.warn("hmrc-scope-check: could not check who used this tab before:", error);
  }

  /**
   * Keep a request while the person signs in to HMRC.
   * @param {string} key - where the page keeps the request
   * @param {object} request
   * @param {string} state - the state of the sign-in that this request starts
   */
  function holdForSignIn(key, request, state) {
    hasLeftWithRequest = true;
    sessionStorage.setItem("oauth_state", state);
    sessionStorage.setItem(key, JSON.stringify(request));
    sessionStorage.setItem(WAITING_KEY, JSON.stringify({ key, state, person: signedInPerson() }));
  }

  /**
   * Record that a sign-in to HMRC finished, for the page that started it.
   * @param {string} state - the state that HMRC sent back, once it is checked
   */
  function signInFinished(state) {
    sessionStorage.setItem(FINISHED_KEY, JSON.stringify({ state, finishedAt: Date.now() }));
  }

  function showNothingSent() {
    window.showStatus(
      window.siteText(
        "widget.hmrc-request-dropped",
        "Nothing was sent to HMRC. Your request waited for the HMRC sign-in, and Submit no longer holds it. Check the form, then press the button again if you still want to send it.",
      ),
      "warning",
    );
  }

  /**
   * A page calls this once as it opens. The request whose own sign-in has just finished stays where it is, for the
   * page to send. Every other request that waits under the keys is taken away, and the page says that nothing was sent.
   * A request of another person is taken away with nothing for the page to put back.
   * @param {...string} keys - every key that the page keeps a request under
   * @returns {Object<string,object>|null} the requests taken away by their key, or null when the page may send what is left
   */
  function takeAwayRequests(...keys) {
    const waiting = readKept(WAITING_KEY);
    const finished = readKept(FINISHED_KEY);
    // Read once: a reload is not a return from the sign-in.
    sessionStorage.removeItem(FINISHED_KEY);
    if (keys.includes(waiting?.key)) sessionStorage.removeItem(WAITING_KEY);
    const age = openedAt - finished?.finishedAt;
    const isOfAnother = Boolean(waiting?.person) && waiting.person !== signedInPerson();
    const isReturn =
      !isOfAnother && keys.includes(waiting?.key) && waiting.state === finished?.state && age >= 0 && age <= LONGEST_RETURN_MS;

    const taken = {};
    for (const key of keys) {
      const request = readKept(key);
      if (!request || (isReturn && key === waiting.key)) continue;
      sessionStorage.removeItem(key);
      taken[key] = request;
    }
    if (isReturn || Object.keys(taken).length === 0) return null;
    showNothingSent();
    return isOfAnother ? null : taken;
  }

  // Set when this page leaves for the sign-in with a request.
  let hasLeftWithRequest = false;

  /** @returns {boolean} whether a request that this tab keeps still waits for an HMRC sign-in */
  function isRequestWaiting() {
    return Boolean(readKept(WAITING_KEY));
  }

  // The browser can bring back the page that left for the sign-in as it was, without opening it again. The request can have
  // gone since, from the page that came back from the sign-in, so this one opens again whether or not one still waits.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && hasLeftWithRequest) window.location.reload();
  });

  window.hmrcScopeCheck = {
    getRequiredScopes,
    getActivityById,
    hasRequiredScopes,
    getOAuthScopeString,
    isTokenSufficient,
    storedGrantId,
    grantHeaders,
    clearHmrcToken,
    holdForSignIn,
    signInFinished,
    takeAwayRequests,
    isRequestWaiting,
    signedInPerson,
  };
})();
