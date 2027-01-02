// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// A pass link goes to the pass page. replace keeps this page out of the history.
const passForward = new URLSearchParams(window.location.search).get("pass") ? "/pass.html" + window.location.search : null;
if (passForward) window.location.replace(passForward);

// page-chrome.js gives the text in the chosen language; without it the English stands.
const siteText = (id, english, values) =>
  window.siteText
    ? window.siteText(id, english, values)
    : english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));

const unknownError = () => siteText("bundles.unknown-error", "Unknown error");
const manageSubscriptionText = () => siteText("bundles.manage-subscription", "Manage Subscription");

// A form sends the reader here with its path as next, and gets them back once they hold a bundle that
// opens it. lib/next-form.js checks the path against the catalogue, so nothing uses next before that has loaded.
const NEXT_FORM_KEY = "bundlesNextForm";
const nextFromAddress = readNextFromAddress();
const checkoutAnswer = new URLSearchParams(window.location.search).get("checkout");
let __purchaseRecorded = Promise.resolve();
let __nextFormRules = null; // lib/next-form.js, loaded with the catalogue
let __nextForm = "";

// Stripe's return address carries no next, so the trip to the checkout keeps it in this tab.
function readNextFromAddress() {
  const url = new URL(window.location.href);
  const next = url.searchParams.get("next");
  if (next || !url.searchParams.has("checkout")) return next;
  try {
    const kept = sessionStorage.getItem(NEXT_FORM_KEY);
    sessionStorage.removeItem(NEXT_FORM_KEY);
    if (kept) {
      url.searchParams.set("next", kept);
      window.history.replaceState(null, "", url);
    }
    return kept;
  } catch {
    return null;
  }
}

function keepNextFormForCheckout() {
  try {
    if (__nextForm) sessionStorage.setItem(NEXT_FORM_KEY, __nextForm);
    else sessionStorage.removeItem(NEXT_FORM_KEY);
  } catch {}
}

// The reader can come back from another tab before the page knows the form, or while it loads the form's name. The first
// waits until the form is known.
let __awaitsBundle = false;
let __cameBackEarly = false;
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (__awaitsBundle) lookForNextFormBundle();
  else __cameBackEarly = true;
});

async function initNextForm() {
  if (!nextFromAddress) return;
  __nextFormRules = await import("/lib/next-form.js");
  __nextForm = __nextFormRules.formPathFrom(nextFromAddress, __catalogueData);
  if (!__nextForm) return;
  // The quarter's totals fill the VAT form only.
  if (totalsHelp && /\/hmrc\/vat\/submitVat\.html$/.test(__nextForm)) totalsHelp.open = true;
  // The pass form sends the reader to the pass page, which reads next too.
  document.getElementById("passEntryForm")?.append(domEl("input", { type: "hidden", name: "next", value: __nextForm }));
  if (__nextFormRules.isBookList(__nextForm) && checkoutAnswer === "success") {
    await goBackToBookList();
    return;
  }
  __awaitsBundle = true;
  if (__cameBackEarly) lookForNextFormBundle();
  await offerNextForm(__fullBundleData.filter((b) => b.allocated));
  if (__nextFormRules.isBookList(__nextForm)) sayWhatBookListNeeds();
  else await sayWhatNextFormNeeds();
  watchForPaidBundle();
}

// The list of DIYA-GL books waits for the bundle itself, and then saves the books that the person asked it to.
async function goBackToBookList() {
  if (!window.__submitReady__) await new Promise((resolve) => document.addEventListener("submit-ready", resolve, { once: true }));
  await Promise.race([__purchaseRecorded, new Promise((resolve) => setTimeout(resolve, 2000))]);
  window.location.replace(`${__nextForm}?checkout=success`);
}

function sayWhatBookListNeeds() {
  if (nextFormOffered()) return;
  const text = siteText(
    "bundles.next-books-needs",
    "Resident Pro saves DIYA-GL books to your account. After you pay, you go back to your DIYA-GL books, and they are saved.",
  );
  const back = domEl("a", { href: __nextForm }, siteText("bundles.next-books-back", "Go back without Resident Pro"));
  // The format's name does not break at its hyphen.
  const words = text
    .split(/(DIYA-GL)/)
    .map((part) => (part === "DIYA-GL" ? domEl("span", { class: "next-form-needs__name" }, part) : part));
  document.getElementById("continueToForm").before(domEl("p", { id: "nextFormNeeds", class: "next-form-needs" }, ...words, " ", back));
  document
    .querySelector('button[data-subscribe][data-bundle-id="resident-pro"], [data-bundle-change="resident-pro"]')
    ?.closest(".service-item")
    .scrollIntoView({ block: "center" });
}

const nextFormOffered = () => document.getElementById("continueToForm")?.hidden === false;

// Until the account holds a bundle that opens the form, the page names the form and the bundles that do.
async function sayWhatNextFormNeeds() {
  const bundles = __nextFormRules.namesOfBundlesThatOpen(__catalogueData, __nextForm, ({ name }) => name);
  const form = await __nextFormRules.formName(__nextForm);
  if (nextFormOffered() || !form || bundles.length === 0) return;
  const text =
    bundles.length === 1
      ? siteText(
          "bundles.next-form-needs-one",
          "“{form}” needs the {bundle} bundle. Get it below, and the way back to your form shows here.",
          {
            form,
            bundle: bundles[0],
          },
        )
      : siteText(
          "bundles.next-form-needs",
          "“{form}” needs one of these bundles: {bundles}. Get one below, and the way back to your form shows here.",
          { form, bundles: bundles.join(", ") },
        );
  const holder = document.getElementById("continueToForm");
  holder.before(domEl("p", { id: "nextFormNeeds", class: "next-form-needs" }, text));
}

async function offerNextForm(heldBundles, { focus = false } = {}) {
  if (!__nextForm || nextFormOffered() || !__nextFormRules.bundlesOpenForm(__catalogueData, __nextForm, heldBundles)) return;
  const name = await __nextFormRules.formName(__nextForm);
  if (nextFormOffered()) return;
  const text = name
    ? siteText("bundles.continue-to-named-form", "Continue to {name}", { name })
    : siteText("bundles.continue-to-form", "Continue");
  const link = domEl("a", { id: "continueToFormLink", class: "btn", href: __nextForm }, text);
  const holder = document.getElementById("continueToForm");
  holder.replaceChildren(link);
  holder.hidden = false;
  document.getElementById("nextFormNeeds")?.remove();
  if (focus) link.focus();
}

// A bundle can arrive after the page has read the list: from Stripe's notice, or from another tab. A
// failed read says nothing and the next look tries again.
async function lookForNextFormBundle() {
  const idToken = getIdToken();
  if (!__nextForm || nextFormOffered() || !idToken || window.isTokenExpired?.(idToken)) return;
  try {
    const response = await window.fetchWithIdToken("/api/v1/bundle", {});
    if (!response.ok) return;
    const held = ((await response.json()).bundles || []).filter((b) => b.allocated);
    if (!__nextFormRules.bundlesOpenForm(__catalogueData, __nextForm, held)) return;
    await refreshBundles();
    await offerNextForm(held);
  } catch (err) {
    console.warn("Could not look for the new bundle:", err);
  }
}

// Stripe sends the notice of a payment within seconds as a rule, and tries again for up to 3 days when
// it is not taken. The time of the checkout stays in the tab, so a reload goes on looking.
const PAID_AT_KEY = "bundlesPaidAt";
// The bundle that this tab last asked Stripe for a checkout of.
const PAID_FOR_KEY = "bundlesPaidFor";
const NOTICE_CAN_TAKE_MS = 3 * 24 * 60 * 60 * 1000;
const LOOK_OFTEN_FOR_MS = 2 * 60 * 1000;

function paidAt() {
  try {
    return Number(sessionStorage.getItem(PAID_AT_KEY)) || 0;
  } catch {
    return 0;
  }
}

function watchForPaidBundle() {
  const since = Date.now() - paidAt();
  if (nextFormOffered() || since > NOTICE_CAN_TAKE_MS) {
    try {
      sessionStorage.removeItem(PAID_AT_KEY);
    } catch {}
    return;
  }
  setTimeout(
    async () => {
      if (!document.hidden) await lookForNextFormBundle();
      watchForPaidBundle();
    },
    since < LOOK_OFTEN_FOR_MS ? 3000 : 30000,
  );
}

// A bundle's or an activity's catalogue name in the reader's language.
const shownName = (entry) => (window.siteLanguage?.chrome?.() === "cy" && entry?.nameCy) || entry?.name;
const bundleNameOf = (bundleId) => shownName(__catalogueData?.bundles?.find((cb) => cb.id === bundleId)) || bundleId;
const bundleDescription = (b, fallback) => __descriptions?.bundleDescription(b) || b.description || fallback;

// The token note in the reader's language: the English sentence the catalogue gives, matched by its shape.
const tokenSentenceText = (sentence) => {
  if (sentence === "No limit on tokens.") return siteText("bundles.tokens-unlimited", "No limit on tokens.");
  const match = /^(\d+) (tokens? .*)$/.exec(sentence);
  if (!match) return sentence;
  const count = match[1];
  switch (match[2].replace(/^token /, "tokens ")) {
    case "tokens for 24 hours.":
      return siteText("bundles.tokens-for-24-hours", "{count} tokens for 24 hours.", { count });
    case "tokens for 7 days.":
      return siteText("bundles.tokens-for-7-days", "{count} tokens for 7 days.", { count });
    case "tokens each month.":
      return siteText("bundles.tokens-each-month", "{count} tokens each month.", { count });
    case "tokens each year.":
      return siteText("bundles.tokens-each-year", "{count} tokens each year.", { count });
    default:
      return sentence;
  }
};

// --- helpers
const getIdToken = () => {
  try {
    return localStorage.getItem("cognitoIdToken");
  } catch (e) {
    // In opaque origins (e.g., setContent in tests), localStorage may be inaccessible
    return null;
  }
};

// Lightweight wrappers that use page-level cache when available, with safe fallbacks for tests
const __rc = typeof window !== "undefined" && window.requestCache ? window.requestCache : null;
const fetchAndParse = async (url, opts = {}) => {
  try {
    if (__rc && typeof __rc.getJSON === "function" && !url.endsWith(".toml")) return __rc.getJSON(url, opts);
  } catch {}
  // Fallback: Use fetchWithIdToken if authorization is needed
  const init = opts.init || {};
  const hasAuthHeader = init.headers && (init.headers.Authorization || init.headers.authorization);
  let res;
  if (hasAuthHeader && window.fetchWithIdToken) {
    res = await window.fetchWithIdToken(url, init);
  } else {
    res = await fetch(url, init);
  }

  try {
    if (url.endsWith(".toml")) {
      const text = await res.text();
      return window.TOML ? (await import("/lib/services/catalog-service.js")).parseCatalogueText(text) : null;
    }
    return await res.json();
  } catch {
    return null;
  }
};
const invalidate = (prefix) => {
  try {
    if (__rc && typeof __rc.invalidate === "function") return __rc.invalidate(prefix);
  } catch {}
};

// In-memory bundles state for this page
let __userBundles = [];
let __fullBundleData = []; // Full bundle objects from API (with token info, allocated flag, etc.)
let __fetchBundlesController = null;
let __bundleListing = null; // lib/bundle-listing.js, loaded with the catalogue
let __catalogueData = null; // Catalogue TOML data (stored for re-renders)
let __userBundlesLoaded = false; // True once the first answer about held bundles has arrived
let __catalogueSettled = false; // True once the catalogue has loaded or failed to load
let __currentEnv = null; // Current environment name
let __viewer = null; // What this person has chosen to see: preview features, operator features, account settings
let __catalogService = null; // lib/services/catalog-service.js, read once the catalogue loads
let __descriptions = null; // lib/bundle-description.js, read once the catalogue loads
let __changeNotes = null; // lib/bundle-change-notes.js, read with the held bundles
let __aggregates = null; // lib/services/catalogue-aggregates.js, read once the catalogue loads

// A bundle whose subscription is cancelled and whose paid time is over: a bundle that includes it can have replaced it.
const isEndedSubscription = (b) => b.subscriptionStatus === "canceled" && Boolean(b.expiry) && Date.parse(b.expiry) <= Date.now();

const isOwed = (b) => Boolean(__changeNotes?.isPaymentOwed(b));
const isRenewing = (b) => Boolean(b?.stripeSubscriptionId) && ["active", "trialing"].includes(b.subscriptionStatus) && !b.cancelAtPeriodEnd;

const parseUserBundles = () => (Array.isArray(__userBundles) ? __userBundles : []);

// Fetch bundles from API endpoint (single source of truth, with lightweight caching)
const fetchUserBundles = async () => {
  const idToken = getIdToken();
  if (!idToken) {
    __userBundles = [];
    return __userBundles;
  }

  const userInfoJson = localStorage.getItem("userInfo");
  let userId = null;
  try {
    const userInfo = JSON.parse(userInfoJson);
    userId = userInfo && userInfo.sub;
  } catch {}

  if (userId) {
    const cached = await window.bundleCache.getBundles(userId);
    if (cached && Array.isArray(cached)) {
      __userBundles = cached;
      // Don't return early — fall through to API fetch so __fullBundleData
      // is populated (needed for subscription info, token counts, expiry).
    }
  }

  // Abort previous fetch if any
  if (__fetchBundlesController) {
    __fetchBundlesController.abort();
  }
  __fetchBundlesController = new AbortController();
  const signal = __fetchBundlesController.signal;

  try {
    const bundlesData = await fetchAndParse("/api/v1/bundle", {
      ttlMs: 0,
      init: { headers: { Authorization: `Bearer ${idToken}` }, signal },
    });
    if (bundlesData && bundlesData.bundles && Array.isArray(bundlesData.bundles)) {
      const operatorFeaturesOn = (await import("/lib/services/viewer-settings.js")).isOperatorFeaturesOn();
      __fullBundleData = bundlesData.bundles
        .filter((b) => operatorFeaturesOn || b.bundleId !== "operator")
        .map((b) => (isEndedSubscription(b) ? { ...b, allocated: false } : b));
      __userBundles = __fullBundleData.filter((b) => b.allocated).map((b) => b.bundleId);
      if (userId) {
        await window.bundleCache.setBundles(userId, __userBundles, 5 * 60 * 1000); // 5 minutes TTL
      }
      return __userBundles;
    }
  } catch (err) {
    if (err.name === "AbortError") {
      console.log("Fetch user bundles aborted");
      return __userBundles;
    }
    console.warn("Failed to fetch bundles:", err);
    if (window.showStatus) {
      window.showStatus(
        window.siteText(
          "bundles.read-failed",
          "Your bundles could not be read, so this page may offer a bundle you already hold. Reload the page to try again.",
        ),
        "error",
      );
    }
  } finally {
    if (__fetchBundlesController?.signal === signal) {
      __fetchBundlesController = null;
    }
  }
  __userBundles = [];
  return __userBundles;
};

const hasBundle = (bundles, id) =>
  (bundles || []).some((b) => {
    if (typeof b === "string") return b === id;
    return b?.bundleId === id;
  });

// The suffix after "Request <name>": a free bundle says "free", the others state their token count.
const requestLabelSuffix = (free, tokens) => {
  if (free) return ` (${siteText("bundles.request-free", "free")})`;
  if (!tokens) return "";
  return String(tokens) === "1"
    ? ` (${siteText("bundles.request-one-token", "{count} token", { count: tokens })})`
    : ` (${siteText("bundles.request-tokens", "{count} tokens", { count: tokens })})`;
};

const markToRequest = (btn, message = siteText("bundles.request-bundle", "Request bundle")) => {
  const free = btn.getAttribute("data-free") === "true";
  btn.textContent = message + requestLabelSuffix(free, btn.getAttribute("data-tokens-granted"));
  btn.disabled = false;
  btn.classList.remove("btn-ok");
};

const markGranted = (btn, message = siteText("bundles.added", "Added ✓")) => {
  btn.textContent = message;
  btn.disabled = true;
  btn.classList.add("btn-ok");
};

// The landing attribution analytics.js stored under this key at first sign-in (MK-3): the
// server writes it once onto the account's first bundle and ignores it on every later one.
function readStoredLandingAttribution() {
  try {
    const raw = localStorage.getItem("attribution.landing");
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

// --- request individual bundle
async function requestBundle(bundleId, bundleName, qualifiers = {}) {
  if (!(await window.requireSession())) return false;
  const idToken = getIdToken();

  // Show status immediately before making the request
  showStatus(siteText("bundles.requesting-bundle", "Requesting bundle “{name}”...", { name: bundleName }), "info");

  try {
    const r = await window.fetchWithIdToken("/api/v1/bundle", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ bundleId, qualifiers, acquisition: readStoredLandingAttribution() }),
    });
    const body = await r.json().catch(() => ({}));

    if (r.ok) {
      if (r.status === 202 || body.status === "granted" || body.status === "already_granted") {
        showStatus(siteText("bundles.bundle-added", "Bundle “{name}” added successfully.", { name: bundleName }), "success");
        // Update local state and write through to persistent cache
        if (!hasBundle(__userBundles, bundleId)) {
          __userBundles.push(bundleId);
        }
        const userInfoJson = localStorage.getItem("userInfo");
        let userId = null;
        try {
          const userInfo = JSON.parse(userInfoJson);
          userId = userInfo && userInfo.sub;
        } catch {}
        if (userId) {
          await window.bundleCache.setBundles(userId, __userBundles, 5 * 60 * 1000);
        }
        // Refresh in-memory cache and re-render
        invalidate("/api/v1/bundle");
        try {
          renderCurrentBundles();
        } catch {}
        try {
          updateBundleStatus();
        } catch {}
        // Notify developer mode toggle to refresh
        window.dispatchEvent(new CustomEvent("bundle-changed"));
        offerNextForm([{ bundleId }], { focus: true });
        return true;
      } else {
        showStatus(siteText("bundles.request-unexpected", "Bundle {id} request failed: unexpected response", { id: bundleId }), "error");
      }
    } else {
      showStatus(
        siteText("bundles.request-failed", "Failed to request bundle: {reason}", { reason: body.error || unknownError() }),
        "error",
      );
    }
  } catch (err) {
    showStatus(siteText("bundles.request-error", "Failed to request bundle. Error: {reason}.", { reason: err?.message || err }), "error");
  }
  return false;
}

// Build an element: attrs with an undefined or false value are skipped, a string child becomes a text node.
function domEl(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === undefined || value === false) continue;
    node.setAttribute(key, value === true ? "true" : value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== ""));
  return node;
}

const noteEl = (kind, text) => domEl("p", { class: `bundle-note bundle-note--${kind}` }, text);

// The bundle's token allowance from the catalogue, as a card note; nothing when the catalogue names none.
const tokenNoteEl = (b) => {
  const sentence = __bundleListing?.tokenSentence(b);
  return sentence ? noteEl("plain", tokenSentenceText(sentence)) : null;
};

const serviceItemEl = (...children) => domEl("div", { class: "service-item" }, ...children);

function manageButtonEl(bundleId) {
  const name = bundleNameOf(bundleId);
  return domEl(
    "button",
    {
      "type": "button",
      "class": "btn btn-outline service-btn",
      "data-bundle-id": bundleId,
      "data-bundle-name": name,
      "data-manage-subscription": "true",
    },
    siteText("bundles.manage-subscription-name", "Manage Subscription — {name}", { name }),
  );
}

// --- render one catalog card
const cardEl = (b) => {
  const name = String((b && (shownName(b) || b.id)) || "");
  const tg = b.tokensGranted;
  const enable = b.enable || "never";

  const bundleButton = (cls, extra, label, withTokens = false) =>
    domEl(
      "button",
      {
        "type": "button",
        "class": cls,
        "data-bundle-id": b.id,
        "data-bundle-name": name,
        "data-tokens-granted": withTokens && tg !== undefined ? tg : undefined,
        ...extra,
      },
      label,
    );

  // Check capacity availability from API response (for bundles with a cap)
  const fullEntry = __fullBundleData.find((fb) => fb.bundleId === b.id);
  const capacityAvailable = fullEntry?.bundleCapacityAvailable !== false;

  // Check if pass validation enables this bundle
  let passCode = null;
  try {
    const pv = sessionStorage.getItem("passValidation");
    if (pv) {
      const parsed = JSON.parse(pv);
      if (parsed.bundleId === b.id && parsed.valid) passCode = parsed.code;
    }
  } catch {}

  const allocation = b.allocation || "";
  const manageCard = () =>
    serviceItemEl(
      manageButtonEl(b.id),
      isOwed(fullEntry)
        ? noteEl("warn", siteText("bundles.payment-due", "A payment is due"))
        : noteEl("ok", siteText("bundles.active-subscription", "Active subscription")),
    );
  const hasActiveSubscription = () => __fullBundleData.some((fb) => fb.bundleId === b.id && fb.allocated && fb.stripeSubscriptionId);
  const holdsThisBundle = () => __fullBundleData.some((fb) => fb.bundleId === b.id && fb.allocated);
  // A held bundle whose parts include this one: the customer already has it through that bundle.
  const holderIncludingThis = () => {
    if (!__aggregates || !__catalogueData) return null;
    const heldId = __fullBundleData
      .filter((fb) => fb.allocated && fb.bundleId !== b.id)
      .map((fb) => fb.bundleId)
      .find((id) => __aggregates.includedBundleIds(__catalogueData, id).includes(b.id));
    if (!heldId) return null;
    return bundleNameOf(heldId);
  };
  const replacedBundleNotes = () => {
    if (!__changeNotes || !__catalogueData) return null;
    const dateText = (date) => dateInReaderLanguage(new Date(date));
    const notes = __changeNotes.bundleChangeNotes({ catalogue: __catalogueData, bundles: __fullBundleData, bundleId: b.id, dateText });
    if (notes.length === 0) return null;
    return domEl("div", { "class": "bundle-change", "data-bundle-change": b.id }, ...notes.map((text) => noteEl("info", text)));
  };
  const heldCard = () => {
    if (hasActiveSubscription()) return manageCard();
    if (holdsThisBundle())
      return serviceItemEl(domEl("strong", {}, name), noteEl("ok", siteText("bundles.you-hold", "You hold this bundle")));
    const holderName = holderIncludingThis();
    if (holderName)
      return serviceItemEl(
        domEl("strong", {}, name),
        noteEl("ok", siteText("bundles.included-in", "Included in {name}", { name: holderName })),
      );
    return null;
  };

  // on-pass without valid pass: disabled with reason on button
  if (enable === "on-pass" && !passCode) {
    return serviceItemEl(
      bundleButton(
        "btn service-btn",
        { "data-requires-pass": "true", "data-disabled-reason": "on-pass", "disabled": "" },
        siteText("bundles.pass-required", "Pass required — {name}", { name }),
        true,
      ),
      noteEl("warn", siteText("bundles.pass-required-note", "Enter a pass invitation above to unlock this bundle")),
    );
  }

  // on-pass-on-subscription with valid pass: show Subscribe or Manage button
  if (allocation === "on-pass-on-subscription" && passCode) {
    if (hasActiveSubscription()) return manageCard();
    return serviceItemEl(
      bundleButton(
        "btn service-btn",
        { "data-subscribe": "true" },
        siteText("bundles.subscribe-month", "Subscribe {price}/mo — {name}", { price: "£9.99", name }),
      ),
      noteEl("plain", siteText("bundles.monthly-via-stripe", "Monthly subscription via Stripe")),
    );
  }

  // on-subscription allocation with always-visible: show Subscribe or Manage button
  if (allocation === "on-subscription" && enable === "always") {
    const held = heldCard();
    if (held) return held;

    const changeNotes = replacedBundleNotes();
    const about = [
      noteEl("plain", bundleDescription(b, siteText("bundles.via-stripe", "Subscription via Stripe"))),
      b.id === "resident-pro" && __descriptions?.residentProSendsIncomeTax(__catalogueData, __currentEnv)
        ? noteEl(
            "plain",
            siteText("bundles.resident-pro-income-tax", "It also sends Income Tax quarterly updates and the year end to HMRC."),
          )
        : null,
      tokenNoteEl(b),
    ];
    const owed = __changeNotes.owedIncludedBundle({ catalogue: __catalogueData, bundles: __fullBundleData, bundleId: b.id });
    if (owed) return serviceItemEl(domEl("strong", {}, name), changeNotes, manageButtonEl(owed.bundleId), ...about);
    // Two prices per bundle (annual and monthly): the annual (default) price is the
    // main Subscribe button, the monthly price is a text link beneath it.
    const prices = Array.isArray(b.prices) ? b.prices : [];
    if (prices.length > 1) {
      const annual = prices.find((p) => p.interval === "year") || prices.find((p) => p.default) || prices[0];
      const monthly = prices.find((p) => p !== annual && p.interval === "month") || prices.find((p) => p !== annual);
      const annualPrice = formatGbp(annual.amount / 100);
      return serviceItemEl(
        changeNotes,
        bundleButton(
          "btn service-btn",
          { "data-subscribe": "true", "data-interval": "annual" },
          changeNotes
            ? siteText("bundles.change-year", "Change to {name}, {price}/yr", { price: annualPrice, name })
            : siteText("bundles.subscribe-year", "Subscribe {price}/yr — {name}", { price: annualPrice, name }),
        ),
        monthly
          ? domEl(
              "p",
              { class: "bundle-note" },
              bundleButton(
                "link-button",
                {
                  "data-subscribe": "true",
                  "data-interval": "monthly",
                },
                siteText("bundles.or-per-month", "or {price}/month", { price: formatGbp(monthly.amount / 100) }),
              ),
            )
          : null,
        ...about,
      );
    }

    const singlePrice = prices.length === 1 ? formatGbp(prices[0].amount / 100) : null;
    const subscribeLabel = !singlePrice
      ? siteText("bundles.subscribe", "Subscribe — {name}", { name })
      : prices[0].interval === "year"
        ? siteText("bundles.subscribe-year", "Subscribe {price}/yr — {name}", { price: singlePrice, name })
        : siteText("bundles.subscribe-month", "Subscribe {price}/mo — {name}", { price: singlePrice, name });
    return serviceItemEl(
      bundleButton("btn service-btn", { "data-subscribe": "true" }, subscribeLabel),
      noteEl("plain", bundleDescription(b, siteText("bundles.monthly-via-stripe", "Monthly subscription via Stripe"))),
      tokenNoteEl(b),
    );
  }

  // on-subscription: disabled with reason on button (fallback for non-always enable)
  if (enable === "on-subscription") {
    return serviceItemEl(
      bundleButton(
        "btn service-btn",
        { "data-disabled-reason": "on-subscription", "disabled": "" },
        siteText("bundles.subscription-required", "Subscription required — {name}", { name }),
        true,
      ),
      noteEl("warn", siteText("bundles.subscription-required-note", "A subscription is needed for this bundle")),
    );
  }

  // Capacity full: disabled with reason on button (pass bypasses cap)
  if (!capacityAvailable && !passCode) {
    return serviceItemEl(
      bundleButton(
        "btn service-btn",
        { "data-disabled-reason": "capacity", "disabled": "" },
        siteText("bundles.limit-reached", "Limit reached — {name}", { name }),
        true,
      ),
      noteEl("warn", siteText("bundles.limit-reached-note", "All day passes are in use. Try again tomorrow, or choose a bundle.")),
      tokenNoteEl(b),
    );
  }

  // enable = "always": normal enabled button
  const isFree = allocation === "on-request" && !(Array.isArray(b.prices) && b.prices.length > 0);
  return serviceItemEl(
    bundleButton(
      "btn service-btn",
      isFree ? { "data-free": "true" } : {},
      siteText("bundles.request", "Request {name}", { name }) + requestLabelSuffix(isFree, tg),
      true,
    ),
    tokenNoteEl(b),
    isFree
      ? noteEl("plain", siteText("bundles.day-pass-note", "One day, no card. To keep filing after today, choose a plan above."))
      : null,
  );
};

// --- click handler for all request buttons
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-bundle-id]");
  if (!btn || btn.disabled) return;
  // Subscribe and Manage Subscription buttons have their own dedicated handlers
  if (btn.hasAttribute("data-subscribe") || btn.hasAttribute("data-manage-subscription")) return;

  const bundleId = btn.getAttribute("data-bundle-id");
  const bundleName = btn.getAttribute("data-bundle-name") || bundleId;
  const original = btn.textContent;

  // Normal bundle request
  const card = btn.closest(".service-item");
  const qualifiers = {};
  const tx = card?.querySelector('input[name="transactionId"]');
  if (tx?.value) qualifiers.transactionId = tx.value;
  const tier = card?.querySelector('input[name="subscriptionTier"]');
  if (tier?.value) qualifiers.subscriptionTier = tier.value;

  btn.textContent = siteText("bundles.requesting", "Requesting...");
  btn.disabled = true;

  const success = await requestBundle(bundleId, bundleName, qualifiers);
  if (success) {
    markGranted(btn, siteText("bundles.added-name", "Added ✓ {name}", { name: bundleName }));
  } else {
    btn.textContent = original;
    btn.disabled = false;
  }
});

// --- Subscribe click handler
// One checkout at a time per button: the button is disabled before the session check, and stays
// disabled while the browser goes to Stripe.
const subscribeOnce = new WeakMap();

document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-subscribe]");
  if (!btn || btn.disabled) return;
  if (!subscribeOnce.has(btn))
    subscribeOnce.set(
      btn,
      window.guardOnce(() => startCheckout(btn)),
    );
  subscribeOnce.get(btn)();
});

async function startCheckout(btn) {
  btn.disabled = true;
  let going = false;
  // The button stays disabled only while the browser goes to Stripe: a sign-in that cannot be
  // made, a refused checkout or a checkout script that fails to load gives it back.
  try {
    if (await window.requireSession()) going = await askStripeForCheckout(btn);
  } finally {
    if (!going) btn.disabled = false;
  }
}

async function askStripeForCheckout(btn) {
  const bundleId = btn.getAttribute("data-bundle-id");
  const interval = btn.getAttribute("data-interval");

  // GA4 ecommerce: begin_checkout when the user starts a Stripe checkout
  if (typeof gtag === "function") {
    gtag("event", "begin_checkout", {
      currency: "GBP",
      value: 0,
      items: [{ item_id: bundleId }],
    });
  }

  keepNextFormForCheckout();
  try {
    sessionStorage.setItem(PAID_FOR_KEY, bundleId);
  } catch {}
  const { goToStripe } = await import("/lib/stripe-checkout.js");
  return goToStripe("bundleCheckout", {
    headers: window.siteLanguage && window.siteLanguage.current() === "cy" ? { "X-Site-Language": "cy" } : {},
    body: { bundleId, ...(interval && { interval }), acquisition: readStoredLandingAttribution() },
  });
}

// --- Manage Subscription click handler
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-manage-subscription]");
  if (!btn || btn.disabled) return;

  if (!getIdToken()) {
    showStatus(siteText("bundles.sign-in-first", "Please sign in first."), "warning");
    return;
  }

  btn.disabled = true;
  const { goToStripe } = await import("/lib/stripe-checkout.js");
  if (!(await goToStripe("subscriptionPage", { query: { bundleId: btn.getAttribute("data-bundle-id") } }))) btn.disabled = false;
});

// --- reflect previously granted
function updateBundleStatus() {
  const bundles = parseUserBundles();
  document.querySelectorAll("button[data-bundle-id]").forEach((btn) => {
    // Skip subscription-specific buttons — their text is managed by cardEl()
    if (btn.hasAttribute("data-subscribe") || btn.hasAttribute("data-manage-subscription")) return;
    const id = btn.getAttribute("data-bundle-id");
    const name = btn.getAttribute("data-bundle-name") || id;
    if (hasBundle(bundles, id)) {
      markGranted(btn, siteText("bundles.added-name", "Added ✓ {name}", { name }));
    } else if (!btn.hasAttribute("data-disabled-reason")) {
      // Re-enable buttons that are not structurally disabled (on-pass/on-subscription/capacity)
      markToRequest(btn, siteText("bundles.request", "Request {name}", { name }));
    }
  });
}

const messageEl = (text) => domEl("p", { class: "service-description" }, text);

function isListedInCurrentEnvironment(b) {
  return __catalogService.isBundleShown(b, __currentEnv, __viewer);
}

// The help for a person who has only totals stands under the card of the first bundle that files a VAT return.
const totalsHelp = document.getElementById("totalsHelp");
function placeTotalsHelp(container) {
  if (!totalsHelp) return;
  const vatBundles = (__catalogueData.activities || []).find((a) => a.id === "submit-vat")?.bundles || [];
  const vatCard = Array.from(container.children).find((card) =>
    vatBundles.includes(card.querySelector("[data-bundle-id]")?.getAttribute("data-bundle-id")),
  );
  if (vatCard) vatCard.after(totalsHelp);
}

// --- render catalogue bundles (reusable, reads from __catalogueData)
function renderCatalogueBundles() {
  const container = document.getElementById("catalogBundles");
  if (!__catalogueData || !__catalogueData.bundles) {
    container.replaceChildren(messageEl(siteText("bundles.catalog-unavailable", "Catalog unavailable.")));
    return;
  }
  const cards = (__catalogueData.bundles || [])
    .filter((b) => b["allocation"] && b["allocation"] !== "automatic")
    .filter((b) => b["enable"] !== "never")
    .filter((b) => {
      if (!b.hidden) return true;
      // Show hidden bundles if a valid pass unlocks them
      try {
        const pv = sessionStorage.getItem("passValidation");
        if (pv) {
          const parsed = JSON.parse(pv);
          if (parsed.bundleId === b.id && parsed.valid) return true;
        }
      } catch {}
      return false;
    })
    .filter(isListedInCurrentEnvironment)
    .sort((a, b) => (a.allocation === "on-request") - (b.allocation === "on-request"))
    .map(cardEl);
  container.replaceChildren(...(cards.length > 0 ? cards : [messageEl(siteText("bundles.no-bundles", "No bundles available."))]));
  placeTotalsHelp(container);
  updateBundleStatus();
}

// Read current environment from submit.environment-name.txt
async function readEnvironment() {
  return (await import("/lib/services/catalog-service.js")).fetchCurrentEnvironmentName();
}

// A person's own bundles stand over the rest of the block and take as much room as they need, so what is below them shows
// once both lists have arrived. A person who is not signed in has none, and reads it at once.
document.querySelector(".bundles-block")?.classList.toggle("awaits-held-bundles", Boolean(getIdToken()));

// The block holds room for the cards while they load; once both lists have arrived it hands the room back.
function releaseReservedHeight() {
  document.querySelector(".bundles-block")?.classList.add("bundles-settled");
}

const passesSection = window.generatedPasses.mount({
  domEl,
  dateText: dateInReaderLanguage,
  shownName,
  isSignedIn: () => Boolean(getIdToken()),
  heldBundles: parseUserBundles,
  isListed: isListedInCurrentEnvironment,
  // The catalogue once this page can also say which of its bundles are listed, and null before that.
  loadedCatalogue: () => (__catalogService ? __catalogueData : null),
  readCatalogue: async () => __catalogueData || (await fetchAndParse("/submit.catalogue.toml", { ttlMs: 300000 })),
});

const affiliateSections = window.affiliateProgramme.mount({
  domEl,
  isSignedIn: () => Boolean(getIdToken()),
  configSetNote: () => configSetNote(),
  onChange: () => renderCurrentBundles(),
});

// --- bootstrap: fetch catalog and render. The promise lets initPage wait for the catalogue
// before it validates a ?pass= code, so the pass status names the bundle, not its id.
const __catalogueReady = (async function () {
  const container = document.getElementById("catalogBundles");
  try {
    [__changeNotes] = await Promise.all([import("/lib/bundle-change-notes.js"), fetchUserBundles()]);
    __userBundlesLoaded = true;
    // Rows take their place now with a blank name; the catalogue supplies the names.
    renderCurrentBundles();

    const idToken = getIdToken();
    const headers = idToken ? { Authorization: `Bearer ${idToken}` } : undefined;
    __catalogueData = await fetchAndParse("/submit.catalogue.toml", {
      ttlMs: 300000,
      init: headers ? { headers } : undefined,
    });
    if (!__catalogueData || !__catalogueData.bundles) {
      container.replaceChildren(messageEl(siteText("bundles.catalog-unavailable", "Catalog unavailable.")));
      __catalogueSettled = true;
      renderCurrentBundles();
      releaseReservedHeight();
      return;
    }

    __currentEnv = await readEnvironment();
    __viewer = await (await import("/lib/services/viewer-settings.js")).fetchViewer();
    __catalogService = await import("/lib/services/catalog-service.js");
    __bundleListing = await import("/lib/bundle-listing.js");
    __aggregates = await import("/lib/services/catalogue-aggregates.js");
    __descriptions = await import("/lib/bundle-description.js");
    renderCatalogueBundles();
    __catalogueSettled = true;
    renderCurrentBundles();
    passesSection.showEmptyText();
    releaseReservedHeight();
    initNextForm().catch((err) => console.warn("The way back to the form could not be offered:", err));
  } catch (err) {
    try {
      console.error("[bundles.html] Catalog bootstrap error:", err && (err.stack || err.message || err));
    } catch {}
    container.replaceChildren(messageEl(siteText("bundles.catalog-failed", "Failed to load catalog.")));
    __catalogueSettled = true;
    renderCurrentBundles();
    releaseReservedHeight();
  }
})();

const configSetNote = () => siteText("bundles.config-set-note", "Set for your account by DIY Accounting");

// The catalogue phrase follows "you can"; shown alone it starts with a capital and ends with a full stop.
function passSummarySentence(passSummary) {
  const phrase = typeof passSummary === "string" ? passSummary.trim() : "";
  return phrase ? phrase.charAt(0).toUpperCase() + phrase.slice(1) + "." : "";
}

// Two groups: bundles held through a plan, a pass or a request, and bundles that the site's
// configuration sets. A group with no row has no heading.
function groupedBundleRows(rows) {
  const groups = [
    [siteText("bundles.group-plan-or-passes", "From your plan or passes"), rows.filter((entry) => !entry.configDriven)],
    [siteText("bundles.group-set-for-account", "Set for your account"), rows.filter((entry) => entry.configDriven)],
  ];
  return groups.flatMap(([title, members]) =>
    members.length === 0 ? [] : [domEl("h3", { class: "bundle-group-heading" }, title), ...members.map((entry) => entry.row)],
  );
}

// The date means a payment to a person whose subscription goes on, and an end to any other.
function heldEndText(held, date) {
  if (isRenewing(held)) return siteText("bundles.held-renews", "subscription renews {date}", { date });
  if (held.stripeSubscriptionId && held.cancelAtPeriodEnd)
    return siteText("bundles.held-ends", "subscription ends {date} and does not renew", { date });
  return siteText("bundles.held-expires", "expires {date}", { date });
}

// --- render current user bundles with remove buttons
function renderCurrentBundles() {
  const container = document.getElementById("currentBundles");
  const bundles = parseUserBundles();

  const bundleRows = bundles.map((bundleEntry) => {
    const bundleId = typeof bundleEntry === "string" ? bundleEntry : bundleEntry.bundleId;

    // Look up display name from catalogue
    const catBundle = __catalogueData?.bundles?.find((cb) => cb.id === bundleId);
    // Until the catalogue settles the name is blank, so an id is never shown.
    const displayName = __catalogueSettled ? bundleNameOf(bundleId) : "\u00a0";

    // Look up full bundle data for token info
    const fullData = __fullBundleData.find((b) => b.bundleId === bundleId && b.allocated);
    const tokensRemaining = fullData?.tokensRemaining;
    const tokensGranted = fullData?.tokensGranted ?? catBundle?.tokensGranted;
    const tokenResetAt = fullData?.tokenResetAt;

    // Build info fragments
    const fragments = [];
    if (tokensGranted !== undefined) {
      fragments.push(
        tokensGranted === 1
          ? siteText("bundles.held-one-token", "1 token allocated")
          : siteText("bundles.held-tokens", "{count} tokens allocated", { count: tokensGranted }),
      );
    }
    if (tokensRemaining !== undefined) {
      fragments.push(siteText("bundles.held-remaining", "{count} remaining", { count: tokensRemaining }));
    }
    if (tokenResetAt) {
      const resetDate = new Date(tokenResetAt);
      if (!isNaN(resetDate.getTime())) {
        fragments.push(siteText("bundles.held-refreshes", "refreshes {date}", { date: dateInReaderLanguage(resetDate) }));
      }
    }
    const expiryStr = fullData?.expiry;
    if (expiryStr && !isOwed(fullData)) {
      const expiryDate = new Date(expiryStr);
      if (!isNaN(expiryDate.getTime())) {
        const shortLived = /^P[01]D$/.test(catBundle?.timeout || "");
        fragments.push(
          shortLived
            ? siteText("bundles.held-expires-at", "expires {date} at {time} UK time", {
                date: dateInReaderLanguage(expiryDate, { timeZone: window.passCard.UK_TIME_ZONE }),
                time: window.passCard.ukClockTime(expiryDate),
              })
            : heldEndText(fullData, dateInReaderLanguage(expiryDate)),
        );
      }
    }

    if (fullData?.configDriven) fragments.push(configSetNote());

    // Like the name, the summary waits for the catalogue service, which picks the reader's language.
    const summary =
      __catalogueSettled && catBundle
        ? passSummarySentence(__catalogService.bundlePassSummary(catBundle, window.siteLanguage?.chrome?.()))
        : "";
    const summaryLine = summary ? domEl("div", { class: "bundle-note bundle-summary" }, summary) : null;
    const infoLine = fragments.length > 0 ? domEl("div", { class: "bundle-note" }, fragments.join(" · ")) : null;

    const owedLine = isOwed(fullData)
      ? noteEl(
          "warn",
          siteText("bundles.payment-due-how", "A payment for this bundle is due. Choose Manage Subscription to pay it at Stripe."),
        )
      : null;

    // Show Manage Subscription button if bundle has an active subscription
    const manageBtn = fullData?.stripeSubscriptionId
      ? domEl(
          "button",
          { "type": "button", "class": "btn btn-outline bundle-row-btn", "data-manage-subscription": "true", "data-bundle-id": bundleId },
          manageSubscriptionText(),
        )
      : null;

    const row = domEl(
      "div",
      {
        class: "service-item bundle-row",
      },
      domEl(
        "span",
        { class: "bundle-row-line" },
        domEl("span", { class: "bundle-row-name" }, displayName),
        manageBtn,
        fullData?.configDriven
          ? null
          : domEl(
              "button",
              { "type": "button", "class": "btn btn-danger-outline bundle-row-btn", "data-remove-bundle-id": bundleId },
              siteText("bundles.remove", "Remove"),
            ),
      ),
      owedLine,
      summaryLine,
      infoLine,
    );
    return { row, configDriven: Boolean(fullData?.configDriven) };
  });

  const affiliateRow = affiliateSections.heldRow();
  if (affiliateRow) bundleRows.push(affiliateRow);

  const bundleCards = groupedBundleRows(bundleRows);
  container.replaceChildren(...bundleCards);

  const section = document.getElementById("currentBundlesSection");
  if (section) {
    section.style.display = bundleCards.length > 0 ? "block" : "none";
  }
  // A render that runs before the held bundles arrive sees an empty list; it must not hand the reserved room back.
  if (__userBundlesLoaded) document.querySelector(".bundles-block")?.classList.toggle("holds-no-bundles", bundleCards.length === 0);
}

// --- click handler for remove buttons
document.addEventListener("click", async (e) => {
  if (e.target.closest("button[data-remove-bundle-id]")) {
    const btn = e.target.closest("button[data-remove-bundle-id]");
    const bundleId = btn.getAttribute("data-remove-bundle-id");
    const held = __fullBundleData.find((b) => b.bundleId === bundleId && b.allocated);
    if (isRenewing(held) || isOwed(held)) {
      const name = bundleNameOf(bundleId);
      const { showPaidRemoveConfirm } = await import("/widgets/paid-remove-confirm.js");
      showPaidRemoveConfirm({ removeButton: btn, name, onRemove: () => removeBundle(bundleId) });
    } else await removeBundle(bundleId);
  }
});

// --- remove individual bundle
async function removeBundle(bundleId, fireAndForget = true) {
  const bundleName = bundleNameOf(bundleId);
  if (!(await window.requireSession())) return;
  const idToken = getIdToken();

  // Show status immediately before making the request
  showStatus(siteText("bundles.removing", "Removing bundle “{name}”...", { name: bundleName }), "info");

  try {
    const response = await window.fetchWithIdToken("/api/v1/bundle", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
      },
      fireAndForget,
      body: JSON.stringify({ bundleId }),
    });

    const result = await response.json().catch(() => ({}));

    if (response.ok) {
      // Update local state and write through to persistent cache
      __userBundles = __userBundles.filter((b) => (typeof b === "string" ? b : b.bundleId) !== bundleId);
      const userInfoJson = localStorage.getItem("userInfo");
      let userId = null;
      try {
        const userInfo = JSON.parse(userInfoJson);
        userId = userInfo && userInfo.sub;
      } catch {}
      if (userId) {
        await window.bundleCache.setBundles(userId, __userBundles, 5 * 60 * 1000);
      }
      invalidate("/api/v1/bundle");
      renderCurrentBundles();
      updateBundleStatus(); // Update the request buttons
      // Notify developer mode toggle to refresh
      window.dispatchEvent(new CustomEvent("bundle-changed"));
      showStatus(siteText("bundles.removed", "Bundle “{name}” removed successfully.", { name: bundleName }), "success");
    } else {
      showStatus(
        siteText("bundles.remove-failed", "Failed to remove bundle: {reason}", { reason: result.error || unknownError() }),
        "error",
      );
    }
  } catch (error) {
    showStatus(siteText("bundles.remove-error", "Failed to remove bundle. Please try again."), "error");
    console.error("Remove bundle error:", error);
  }
}

// Feedback engagement section logic
async function initFeedbackEngagementSection() {
  const section = document.getElementById("feedbackEngagementSection");
  if (!section) return;

  const isLoggedIn = !!getIdToken();
  let alreadyRegistered = false;
  try {
    alreadyRegistered = localStorage.getItem("feedbackEngagementRegistered") === "true";
  } catch {}

  if (!isLoggedIn || alreadyRegistered) return;

  const feature = window.featureFlags ? await window.featureFlags.getFeature("feedback-engagement") : null;
  if (!feature || !feature.enabled || !feature.message) return;
  document.getElementById("feedbackEngagementMessage").textContent = feature.message;

  section.hidden = false;
  section.style.display = "block";

  const joinBtn = document.getElementById("feedbackEngagementBtn");
  if (joinBtn) {
    // If already registered, update button state
    if (alreadyRegistered) {
      joinBtn.textContent = siteText("bundles.feedback-thanks", "Thanks! We'll be in touch soon.");
      joinBtn.classList.add("btn-ok");
      joinBtn.disabled = true;
      return;
    }

    joinBtn.addEventListener("click", async function () {
      joinBtn.disabled = true;
      joinBtn.textContent = siteText("bundles.feedback-sending", "Sending...");
      try {
        const response = await window.fetchWithIdToken("/api/v1/interest", { method: "POST" });
        if (response.ok) {
          joinBtn.textContent = siteText("bundles.feedback-thanks", "Thanks! We'll be in touch soon.");
          joinBtn.classList.add("btn-ok");
          try {
            localStorage.setItem("feedbackEngagementRegistered", "true");
          } catch {}
        } else {
          joinBtn.textContent = siteText("bundles.feedback-try-again", "Try again");
          joinBtn.disabled = false;
        }
      } catch (err) {
        console.error("Feedback engagement failed:", err);
        joinBtn.textContent = siteText("bundles.feedback-try-again", "Try again");
        joinBtn.disabled = false;
      }
    });
  }
}

// Chromium's Intl has no Welsh dates, so a Welsh date is written here with HMRC's Welsh month names.
const WELSH_MONTHS = [
  "Ionawr",
  "Chwefror",
  "Mawrth",
  "Ebrill",
  "Mai",
  "Mehefin",
  "Gorffennaf",
  "Awst",
  "Medi",
  "Hydref",
  "Tachwedd",
  "Rhagfyr",
];
const WELSH_SHORT_MONTHS = ["Ion", "Chwef", "Maw", "Ebr", "Mai", "Meh", "Gorff", "Awst", "Medi", "Hyd", "Tach", "Rhag"];

function dateInReaderLanguage(date, { month = "long", utc = false, timeZone = utc ? "UTC" : undefined } = {}) {
  if (window.siteLanguage?.chrome?.() !== "cy") {
    return date.toLocaleDateString("en-GB", { day: "numeric", month, year: "numeric", ...(timeZone ? { timeZone } : {}) });
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "numeric", year: "numeric", ...(timeZone ? { timeZone } : {}) })
      .formatToParts(date)
      .map(({ type, value }) => [type, Number(value)]),
  );
  return `${parts.day} ${(month === "short" ? WELSH_SHORT_MONTHS : WELSH_MONTHS)[parts.month - 1]} ${parts.year}`;
}

// Read the held bundles again, past every cache, and draw the page from them.
async function refreshBundles() {
  invalidate("/api/v1/bundle");
  try {
    const uij = localStorage.getItem("userInfo");
    const uid = uij && JSON.parse(uij)?.sub;
    if (uid) await window.bundleCache.clearBundles(uid);
  } catch {}
  await fetchUserBundles();
  try {
    renderCurrentBundles();
  } catch {}
  try {
    renderCatalogueBundles();
  } catch {}
  window.dispatchEvent(new CustomEvent("bundle-changed"));
}

// What the account holds in a list of bundles, as one text to compare with a later list.
function holdingsText(bundles) {
  return JSON.stringify(
    bundles
      .filter((b) => b.allocated && b.bundleId !== "operator" && !isEndedSubscription(b))
      .map((b) => [b.bundleId, b.tokensGranted, b.tokensRemaining, b.expiry]),
  );
}

const holdsInForce = (bundles, bundleId) => bundles.some((b) => b.allocated && b.bundleId === bundleId && !isEndedSubscription(b));

function sayPaymentIsThrough() {
  showStatus(
    siteText("bundles.checkout-paid", "Your payment is through. Your bundle comes in a moment, and this page then shows it."),
    "success",
    { requestId: "checkout" },
  );
}

function sayBundleIsHere() {
  showStatus(siteText("bundles.checkout-success", "Subscription activated! Your bundle has been added."), "success", {
    requestId: "checkout",
  });
}

// Stripe's notice of a payment can come after the page has read the bundles. The page looks again after each of these
// waits, three minutes in all, and stops when the bundle paid for is there. For a checkout that another page started
// and that names no bundle, that is when what the account holds has changed. A failed read says nothing.
const PAID_BUNDLE_WAITS_MS = [3000, 3000, 6000, 12000, 24000, 48000, 84000];

async function lookForPaidBundle(paidFor, [wait, ...laterWaits] = PAID_BUNDLE_WAITS_MS) {
  if (wait === undefined) return;
  await new Promise((resolve) => setTimeout(resolve, wait));
  try {
    const response = await window.fetchWithIdToken("/api/v1/bundle", {});
    const bundles = response.ok ? (await response.json()).bundles || [] : null;
    const isHere = paidFor ? holdsInForce : (now) => holdingsText(now) !== holdingsText(__fullBundleData);
    if (bundles && isHere(bundles, paidFor)) {
      await refreshBundles();
      sayBundleIsHere();
      return;
    }
  } catch (err) {
    console.warn("Could not look for the paid bundle:", err);
  }
  await lookForPaidBundle(paidFor, laterWaits);
}

// What Stripe's checkout was for and what it took, or {} when it cannot be read.
async function readCheckoutSession(sessionId) {
  try {
    const response = await window.fetchWithIdToken(`/api/v1/billing/checkout/${encodeURIComponent(sessionId)}`);
    return response.ok ? await response.json() : {};
  } catch (err) {
    console.warn("Could not read the checkout session:", err);
    return {};
  }
}

// The bundle just paid for: the one this tab went to Stripe for, or the one that Stripe's session names.
async function bundlePaidFor(checkoutSession) {
  try {
    const kept = sessionStorage.getItem(PAID_FOR_KEY);
    sessionStorage.removeItem(PAID_FOR_KEY);
    if (kept) return kept;
  } catch {}
  return (await checkoutSession)?.bundleId;
}

async function followPayment(checkoutSession) {
  const [paidFor] = await Promise.all([bundlePaidFor(checkoutSession), refreshBundles()]);
  if (paidFor && holdsInForce(__fullBundleData ?? [], paidFor)) sayBundleIsHere();
  else await lookForPaidBundle(paidFor);
}

// --- page init
try {
  sessionStorage.removeItem("currentActivity");
  if (new URLSearchParams(window.location.search).get("checkout") === "success") sessionStorage.setItem(PAID_AT_KEY, String(Date.now()));
} catch {}

// Initialize page - wait for submit.js module to be ready
function initPage() {
  if (passForward) return;
  checkAuthStatus();
  initFeedbackEngagementSection();
  passesSection.load(false);
  affiliateSections.load();

  // Handle checkout result from Stripe redirect
  const urlParams = new URLSearchParams(window.location.search);
  const checkoutResult = urlParams.get("checkout");
  if (checkoutResult === "success") {
    sayPaymentIsThrough();
    const sessionId = urlParams.get("session_id");
    // Clear URL params without reload
    const url = new URL(window.location);
    url.searchParams.delete("checkout");
    url.searchParams.delete("session_id");
    window.history.replaceState({}, "", url);

    const checkoutSession = sessionId ? readCheckoutSession(sessionId) : null;

    // GA4 ecommerce: purchase, once, for this completed Stripe checkout session
    if (checkoutSession && typeof gtag === "function") {
      __purchaseRecorded = (async () => {
        try {
          const body = await checkoutSession;
          if (body.amountTotal != null) {
            gtag("event", "purchase", {
              transaction_id: sessionId,
              value: body.amountTotal / 100,
              currency: body.currency,
              items: [{ item_id: body.bundleId }],
            });
          }
        } catch (err) {
          console.warn("Failed to record purchase event:", err);
        }
      })();
    }

    followPayment(checkoutSession);
  } else if (checkoutResult === "canceled") {
    showStatus(
      siteText("bundles.checkout-canceled", "The checkout was cancelled, and nothing was charged. You can try again when you're ready."),
      "info",
    );
    const url = new URL(window.location);
    url.searchParams.delete("checkout");
    window.history.replaceState({}, "", url);
  }
}

if (window.__submitReady__) {
  initPage();
} else {
  document.addEventListener("submit-ready", initPage, { once: true });
}
