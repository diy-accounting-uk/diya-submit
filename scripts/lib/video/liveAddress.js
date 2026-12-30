// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// scripts/lib/video/liveAddress.js
//
// A page makes the links and QR codes it shows from its own address, so a recording of the simulator
// shows http://localhost:3000. A scene script with "liveAddress": true opens the simulator's pages at
// the live site's address instead: a Playwright route answers each request to that address from the
// simulator, and the browser is barred from the live site itself.
//
// Playwright does not route the request that follows a redirect, so a redirect of a document (the way
// back from a sign-in) is answered with a page that opens the next address as a request of its own.

export const LIVE_ORIGIN = "https://submit.diyaccounting.co.uk";

const LIVE_HOST = new URL(LIVE_ORIGIN).hostname;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const SIGN_IN_PATH = "/auth/login.html";

function isLocal(url) {
  return url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
}

/**
 * The origin of the site on this machine that answers for the live address.
 * @param {string} baseUrl
 * @returns {string}
 */
export function localSiteOrigin(baseUrl) {
  const url = new URL(baseUrl);
  if (!isLocal(url)) {
    throw new Error(`a scene script with liveAddress records the simulator on this machine, not ${url.origin}`);
  }
  return url.origin;
}

/**
 * The launch options of a browser that cannot reach the live site: its name resolves to nothing, and a
 * proxy, which would resolve the name itself, is not asked for it.
 * @param {Record<string, string|undefined>} env - the environment the browser starts with
 */
export function barredFromLiveSite(env) {
  const withoutProxy = [env.no_proxy ?? env.NO_PROXY, LIVE_HOST].filter(Boolean).join(",");
  return {
    args: [`--host-resolver-rules=MAP ${LIVE_HOST} ~NOTFOUND`],
    env: { ...env, no_proxy: withoutProxy, NO_PROXY: withoutProxy },
  };
}

/** A document that opens the address in its place, as the redirect it stands for does. */
export function onwardPage(address) {
  const literal = JSON.stringify(address).replaceAll("<", "\\u003c");
  return `<!doctype html><meta charset="utf-8"><title></title><script>window.location.replace(${literal})</script>`;
}

/**
 * The browser-side body of the init script: the sign-in page offers the simulator's identity provider
 * at a local address only, so the page at the live address loads the script that offers it.
 * @param {{liveOrigin: string, signInPath: string}} options
 */
export function simulatorSignInInitScript({ liveOrigin, signInPath }) {
  if (window.location.origin !== liveOrigin || window.location.pathname !== signInPath) return;
  document.addEventListener("DOMContentLoaded", () => {
    const script = document.createElement("script");
    script.src = "/auth/login-mock-addon.js";
    document.body.appendChild(script);
  });
}

/**
 * Opens the site on this machine at the live address in every page of the context.
 * @param {import("playwright").BrowserContext} context
 * @param {string} siteOrigin - from localSiteOrigin
 */
export async function openAtLiveAddress(context, siteOrigin) {
  const atSite = (address) => {
    const url = new URL(address);
    return url.origin === LIVE_ORIGIN ? `${siteOrigin}${url.pathname}${url.search}` : address;
  };
  const answerWithOnwardPage = (route, address) =>
    route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: onwardPage(address) });

  await context.addInitScript(simulatorSignInInitScript, { liveOrigin: LIVE_ORIGIN, signInPath: SIGN_IN_PATH });
  await context.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const isDocument = request.resourceType() === "document";
    if (url.origin !== LIVE_ORIGIN && !(isDocument && isLocal(url))) return route.fallback();
    if (url.origin === siteOrigin && request.method() === "GET") {
      return answerWithOnwardPage(route, `${LIVE_ORIGIN}${url.pathname}${url.search}`);
    }
    const response = await route.fetch({ url: atSite(url.href), maxRedirects: 0 });
    const { location } = response.headers();
    if (isDocument && location && REDIRECT_STATUSES.has(response.status())) {
      return answerWithOnwardPage(route, new URL(location, url).href);
    }
    return route.fulfill({ response });
  });

  // page.request and context.request send from Node, past every route and past the browser's bar.
  const { request } = context;
  const fetchFromNode = request.fetch.bind(request);
  request.fetch = (target, options) => fetchFromNode(typeof target === "string" ? atSite(target) : target, options);
}
