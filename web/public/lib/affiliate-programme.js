// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/affiliate-programme.js
// The affiliate programme on the Bundles page: a person applies through Stripe, sees their status among the bundles that
// they hold and can give it up, and an operator sets the tier and the state of a referrer.

(function () {
  "use strict";

  // page-chrome.js gives the text in the chosen language; without it the English stands.
  function siteText(id, english, values) {
    if (window.siteText) return window.siteText(id, english, values);
    return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
  }

  // Commission lines already earned at a cash tier stay held while the affiliate is not approved, and the
  // referrer earns the customer credit tier on new referrals.
  const affiliateWithdrawText = () =>
    siteText(
      "bundles.affiliate-withdraw-confirm",
      "Remove your approved affiliate status? Commission you have earned stays held and is not paid while you are not approved. New referrals earn credit on your own subscription instead. To become an affiliate again, contact support.",
    );

  const AFFILIATE_APPLY_TEXT = {
    none: () => ({
      text: siteText("bundles.apply-none", "You have not applied."),
      button: siteText("bundles.apply-button", "Apply with Stripe"),
    }),
    started: () => ({
      text: siteText("bundles.apply-started", "Your application is started. Finish the Stripe steps to send it."),
      button: siteText("bundles.apply-continue", "Continue with Stripe"),
    }),
    submitted: () => ({
      text: siteText("bundles.apply-submitted", "Stripe has your details. We review the application and tell you our decision by email."),
      button: null,
    }),
    approved: () => ({ text: siteText("bundles.apply-approved", "You are an approved affiliate."), button: null }),
    ended: () => ({ text: siteText("bundles.apply-ended", "This affiliate has ended."), button: null }),
  };

  function affiliateApplyView(application) {
    if (application.state === "approved") return AFFILIATE_APPLY_TEXT.approved();
    if (application.state === "ended") return AFFILIATE_APPLY_TEXT.ended();
    if (application.state === "applied") {
      return application.detailsSubmitted ? AFFILIATE_APPLY_TEXT.submitted() : AFFILIATE_APPLY_TEXT.started();
    }
    return AFFILIATE_APPLY_TEXT.none();
  }

  function connectAccountText({ hasConnectAccount, detailsSubmitted, transfersActive }) {
    if (!hasConnectAccount) return siteText("bundles.affiliate-no-stripe", ", no Stripe account");
    const details = detailsSubmitted
      ? siteText("bundles.affiliate-details-submitted", ", Stripe details submitted")
      : siteText("bundles.affiliate-details-not-submitted", ", Stripe details not submitted");
    const transfers = transfersActive
      ? siteText("bundles.affiliate-transfers-active", ", transfers active")
      : siteText("bundles.affiliate-transfers-not-active", ", transfers not active");
    return details + transfers;
  }

  function showAffiliate(affiliate) {
    document.getElementById("affiliateTier").value = affiliate.tier;
    document.getElementById("affiliateState").value = affiliate.state;
    document.getElementById("affiliateResult").textContent =
      siteText("bundles.affiliate-tier-state", "Tier {tier}, state {state}", { tier: affiliate.tier, state: affiliate.state }) +
      (affiliate.approvedAt ? siteText("bundles.affiliate-approved-at", ", approved {date}", { date: affiliate.approvedAt }) : "") +
      connectAccountText(affiliate);
  }

  /**
   * Starts the programme's sections for this page. Nothing shows until load().
   * @param {object} page
   * @param {Function} page.domEl - builds an element from a tag, its attributes and its children
   * @param {() => boolean} page.isSignedIn
   * @param {() => string} page.configSetNote - the note of a row that the person cannot remove
   * @param {() => void} page.onChange - called when the person's status is read or changes, for the page to draw its row
   * @returns {{load: () => void, heldRow: () => {row: Element, configDriven: boolean}|null}} heldRow is the status as a row of
   *   the held bundles, or null for a person who is no affiliate
   */
  function mount({ domEl, isSignedIn, configSetNote, onChange }) {
    // The person's own state, from GET /api/v1/affiliate/application.
    let application = null;

    // The affiliate status row of the list of held bundles: shown for an approved affiliate and for one that
    // configuration sets; only an approved affiliate that configuration does not set can remove it.
    function affiliateRowEl() {
      if (!application || !(application.state === "approved" || application.configDriven)) return null;
      const approvedNote = [siteText("bundles.affiliate-approved", "approved"), application.terms?.name].filter(Boolean).join(" · ");
      const note = application.configDriven ? configSetNote() : approvedNote;
      return domEl(
        "div",
        { "class": "service-item bundle-row", "data-affiliate-row": "true" },
        domEl(
          "span",
          { class: "bundle-row-line" },
          domEl(
            "span",
            { class: "bundle-row-name" },
            application.configDriven
              ? siteText("bundles.family-affiliate", "Family affiliate")
              : siteText("bundles.affiliate", "Affiliate"),
          ),
          application.configDriven
            ? null
            : domEl(
                "button",
                { "type": "button", "class": "btn btn-danger-outline bundle-row-btn", "data-withdraw-affiliate": "true" },
                siteText("bundles.remove", "Remove"),
              ),
        ),
        domEl("div", { class: "bundle-note" }, note),
      );
    }

    function showAffiliateWithdrawConfirm(anchor) {
      document.getElementById("affiliateWithdrawConfirm")?.remove();
      const panel = domEl(
        "div",
        {
          "id": "affiliateWithdrawConfirm",
          "class": "pass-delete-confirm",
          "role": "group",
          "aria-label": siteText("bundles.affiliate-withdraw-label", "Confirm removal of affiliate status"),
        },
        domEl("p", { class: "pass-delete-confirm-text" }, affiliateWithdrawText()),
        domEl(
          "div",
          { class: "bundle-row-line" },
          domEl(
            "button",
            { type: "button", class: "btn btn-small btn-danger-outline affiliate-withdraw-confirm-yes" },
            siteText("bundles.affiliate-withdraw-yes", "Yes, remove"),
          ),
          domEl(
            "button",
            { type: "button", class: "btn btn-small btn-secondary affiliate-withdraw-confirm-keep" },
            siteText("bundles.affiliate-withdraw-keep", "Keep"),
          ),
        ),
      );
      anchor.insertAdjacentElement("beforeend", panel);
      panel.querySelector(".affiliate-withdraw-confirm-yes").focus();
    }

    async function withdrawAffiliate() {
      const yes = document.querySelector(".affiliate-withdraw-confirm-yes");
      if (yes) yes.disabled = true;
      try {
        const res = await window.fetchWithIdToken("/api/v1/affiliate/application", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "withdraw" }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
        application = { ...application, state: body.state };
        document.getElementById("affiliateWithdrawConfirm")?.remove();
        onChange();
        renderAffiliateApplyState();
        window.showStatus(siteText("bundles.affiliate-removed", "Your affiliate status is removed."), "success");
      } catch (err) {
        if (yes) yes.disabled = false;
        window.showStatus(
          siteText("bundles.affiliate-not-removed", "Your affiliate status was not removed ({message})", { message: err.message }),
          "error",
        );
      }
    }

    document.addEventListener("click", (e) => {
      const withdraw = e.target.closest("button[data-withdraw-affiliate]");
      if (withdraw) {
        showAffiliateWithdrawConfirm(withdraw.closest(".bundle-row"));
        return;
      }
      if (e.target.closest(".affiliate-withdraw-confirm-yes")) {
        withdrawAffiliate();
        return;
      }
      if (e.target.closest(".affiliate-withdraw-confirm-keep")) {
        document.getElementById("affiliateWithdrawConfirm")?.remove();
      }
    });

    // Affiliates: a signed-in user applies through Stripe Connect onboarding
    function renderAffiliateApplyState() {
      const view = affiliateApplyView(application);
      document.getElementById("affiliateApplyState").textContent = view.text;
      const button = document.getElementById("affiliateApplyBtn");
      button.hidden = !view.button;
      if (view.button) button.textContent = view.button;
    }

    async function initAffiliateApplySection() {
      if (!isSignedIn()) return;
      const stateEl = document.getElementById("affiliateApplyState");
      document.getElementById("affiliateApplySection").hidden = false;
      try {
        const res = await window.fetchWithIdToken("/api/v1/affiliate/application");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        application = await res.json();
        renderAffiliateApplyState();
        onChange();
      } catch (err) {
        stateEl.textContent = siteText("bundles.apply-read-failed", "Your application could not be read ({message}). Reload the page.", {
          message: err.message,
        });
      }
    }

    document.getElementById("affiliateApplyBtn")?.addEventListener("click", async () => {
      const button = document.getElementById("affiliateApplyBtn");
      button.disabled = true;
      try {
        const res = await window.fetchWithIdToken("/api/v1/affiliate/application", { method: "POST" });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
        if (typeof body.url !== "string" || !body.url.startsWith("https://")) throw new Error("Stripe sent no onboarding link");
        window.location.assign(body.url);
      } catch (err) {
        window.showStatus(
          siteText("bundles.apply-not-started", "The application was not started ({message})", { message: err.message }),
          "error",
        );
        button.disabled = false;
      }
    });

    // Affiliates: an operator sets the tier and state of a referrer
    async function initAffiliateSection() {
      if (!isSignedIn()) return;
      const viewer = await (await import("/lib/services/viewer-settings.js")).fetchViewer();
      const bundleResponse = await (await import("/lib/services/viewer-settings.js")).fetchBundleResponse();
      const viewerIsOperator =
        viewer.operatorFeatures && (bundleResponse?.bundles ?? []).some((bundle) => bundle.bundleId === "operator" && bundle.allocated);
      if (!viewerIsOperator) return;
      document.getElementById("affiliateSection").hidden = false;
    }

    document.getElementById("affiliateLookupBtn")?.addEventListener("click", async () => {
      const referrerHash = document.getElementById("affiliateReferrerHash").value.trim();
      const result = document.getElementById("affiliateResult");
      try {
        const res = await window.fetchWithIdToken(`/api/v1/affiliate?referrerHash=${encodeURIComponent(referrerHash)}`);
        if (res.status === 404) {
          result.textContent = siteText("bundles.affiliate-none-for-referrer", "No affiliate for that referrer");
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showAffiliate(await res.json());
      } catch (err) {
        result.textContent = siteText("bundles.affiliate-lookup-failed", "The lookup failed ({message})", { message: err.message });
      }
    });

    document.getElementById("affiliateSaveBtn")?.addEventListener("click", async () => {
      const saveButton = document.getElementById("affiliateSaveBtn");
      const referrerHash = document.getElementById("affiliateReferrerHash").value.trim();
      const tier = document.getElementById("affiliateTier").value;
      const state = document.getElementById("affiliateState").value;
      saveButton.disabled = true;
      try {
        const res = await window.fetchWithIdToken("/api/v1/affiliate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ referrerHash, tier, state }),
        });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.message || `HTTP ${res.status}`);
        }
        showAffiliate(await res.json());
        window.showStatus(siteText("bundles.affiliate-saved", "Affiliate saved"), "success");
      } catch (err) {
        window.showStatus(
          siteText("bundles.affiliate-not-saved", "The affiliate was not saved ({message})", { message: err.message }),
          "error",
        );
      } finally {
        saveButton.disabled = false;
      }
    });

    function load() {
      initAffiliateSection();
      initAffiliateApplySection();
    }

    function heldRow() {
      const row = affiliateRowEl();
      return row ? { row, configDriven: application.configDriven === true } : null;
    }

    return { load, heldRow };
  }

  window.affiliateProgramme = { mount };
})();
