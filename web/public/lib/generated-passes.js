// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/generated-passes.js
// "My generated passes" on the Bundles page: the passes that the person has made, each with its terms, figures, link and
// QR controls, what the passes have earned, and the release and the delete of a pass. The page needs lib/pass-card.js and
// lib/money-format.js too.

(function () {
  "use strict";

  // page-chrome.js gives the text in the chosen language; without it the English stands.
  function siteText(id, english, values) {
    if (window.siteText) return window.siteText(id, english, values);
    return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
  }

  const PASS_ACTIVITY_IDS = ["generate-pass-digital", "generate-pass-physical"];

  const EARNINGS_FORMS = [
    { form: "credit", heading: () => siteText("bundles.earnings-credit", "Credit on your subscription") },
    {
      form: "cash",
      heading: () => siteText("bundles.earnings-cash", "Cash"),
      note: () => siteText("bundles.earnings-cash-not-open", "Cash payments are not open yet."),
    },
  ];

  const hasEarnings = ({ held, payable, paid }) => [held, payable, paid].some(({ totalPence }) => totalPence !== 0);

  // Which of the caller's passes the totals card counts.
  function totalsHeading({ passes, countedPasses }) {
    if (passes === 1) return siteText("bundles.totals-one", "Your one pass");
    if (countedPasses !== passes)
      return siteText("bundles.totals-some", "{counted} of {count} passes (the others are under 3 new accounts together)", {
        counted: countedPasses,
        count: passes,
      });
    return siteText("bundles.totals-all", "All {count} passes", { count: passes });
  }

  const RELEASE_RAISE_BY = 1000;

  const SVG_NS = "http://www.w3.org/2000/svg";

  function trashIconEl() {
    const svg = document.createElementNS(SVG_NS, "svg");
    for (const [name, value] of Object.entries({
      "width": "18",
      "height": "18",
      "viewBox": "0 0 24 24",
      "fill": "none",
      "stroke": "currentColor",
      "stroke-width": "2",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      "focusable": "false",
    })) {
      svg.setAttribute(name, value);
    }
    for (const d of ["M3 6h18", "M8 6V4h8v2", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"]) {
      const path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    }
    return svg;
  }

  const passCheckboxes = () => Array.from(document.querySelectorAll("#generatedPassesList .pass-select"));

  function updatePassSelection() {
    const boxes = passCheckboxes();
    const ticked = boxes.filter((box) => box.checked);
    const selectAll = document.getElementById("selectAllPasses");
    const deleteSelected = document.getElementById("deleteSelectedPassesBtn");
    if (!selectAll || !deleteSelected) return;
    selectAll.checked = boxes.length > 0 && ticked.length === boxes.length;
    selectAll.indeterminate = ticked.length > 0 && ticked.length < boxes.length;
    deleteSelected.disabled = ticked.length === 0;
    deleteSelected.textContent =
      ticked.length > 0
        ? siteText("bundles.delete-selected-count", "Delete selected ({count})", { count: ticked.length })
        : siteText("bundles.delete-selected-d2ab5d", "Delete selected");
  }

  function takeNewPassFromAddress() {
    const url = new URL(window.location.href);
    const code = url.searchParams.get("newPass");
    if (!code) return null;
    url.searchParams.delete("newPass");
    window.history.replaceState(null, "", url);
    return code;
  }

  /**
   * Starts the section for this page. Nothing shows until load().
   * @param {object} page
   * @param {Function} page.domEl - builds an element from a tag, its attributes and its children
   * @param {Function} page.dateText - writes a Date as the reader reads it
   * @param {(entry: object) => string} page.shownName - the catalogue's name of a bundle or an activity, in the reader's language
   * @param {() => boolean} page.isSignedIn
   * @param {() => Array<string|{bundleId: string}>} page.heldBundles
   * @param {(bundle: object) => boolean} page.isListed - whether this environment lists the bundle
   * @param {() => object|null} page.loadedCatalogue
   * @param {() => Promise<object>} page.readCatalogue
   * @returns {{load: (append: boolean) => Promise<void>, showEmptyText: () => void}} load reads the passes, with append the
   *   next page of them; showEmptyText says how to get a pass, once the catalogue has loaded, when the person has none
   */
  function mount({ domEl, dateText, shownName, isSignedIn, heldBundles, isListed, loadedCatalogue, readCatalogue }) {
    let nextPageKey = null;
    // lib/pass-card.js gives the type label, the terms and the figures.
    const passCardHelpers = { siteText, dateText };
    let hasNoPasses = false;

    // The empty-list text says how to generate a pass when a held bundle allows it, and which
    // bundles allow it when none does. It waits for the catalogue and its service, which hold both
    // answers; the catalogue load calls it again once both exist.
    function renderGeneratedPassesEmptyText() {
      const emptyMsg = document.getElementById("generatedPassesEmpty");
      const catalogue = loadedCatalogue();
      if (!emptyMsg || !hasNoPasses || !catalogue?.bundles) return;
      const passActivities = (catalogue.activities || []).filter((a) => PASS_ACTIVITY_IDS.includes(a.id));
      const allowedIds = new Set(passActivities.flatMap((a) => a.bundles || []));
      const heldAllowed = heldBundles().some((entry) => allowedIds.has(typeof entry === "string" ? entry : entry.bundleId));
      if (heldAllowed) {
        const names = passActivities.map(shownName).join(` ${siteText("bundles.or", "or")} `);
        emptyMsg.textContent = siteText(
          "bundles.no-passes-use",
          "You haven't generated any passes yet. Use {names} in the activities list.",
          {
            names,
          },
        );
      } else {
        const offered = catalogue.bundles.filter((b) => allowedIds.has(b.id) && !b.hidden && b.enable === "always").filter(isListed);
        const names = offered.map(shownName).join(", ");
        emptyMsg.textContent = siteText(
          "bundles.no-passes-bundles",
          "You haven't generated any passes yet. A pass is generated from a bundle that allows it: {names}.",
          { names },
        );
      }
      emptyMsg.style.display = "block";
    }

    // A pass just generated lands here with ?newPass=<code>. The code leaves the address as the page
    // starts, so a reload or the language switch does not show its status again, and the first list of
    // generated passes shows it once.
    let newlyGeneratedPassCode = takeNewPassFromAddress();

    // The pass just generated: show it, scroll to it and put focus on it.
    function focusNewlyGeneratedPass() {
      const newCode = newlyGeneratedPassCode;
      if (!newCode) return;
      newlyGeneratedPassCode = null;
      const card = Array.from(document.querySelectorAll("#generatedPassesList [data-pass-code]")).find(
        (el) => el.getAttribute("data-pass-code") === newCode,
      );
      if (!card) return;
      card.setAttribute("tabindex", "-1");
      card.scrollIntoView({ block: "center" });
      card.focus();
      window.showStatus(
        siteText("bundles.pass-generated", "Pass {code} generated. Track what this link earns under My generated passes", {
          code: newCode,
        }),
        "success",
      );
    }

    // One form's totals: held (with the day each part releases), payable and paid.
    function earningsRows({ held, payable, paid }) {
      const pounds = (pence) => window.formatGbp(pence / 100);
      const day = (isoDay) => dateText(new Date(`${isoDay}T00:00:00Z`), { utc: true });
      const releases = held.releases.map((release) =>
        siteText("bundles.earnings-release", "{amount} releases on {date}", {
          amount: pounds(release.amountPence),
          date: day(release.releaseDate),
        }),
      );
      return [
        domEl("li", { "data-earnings": "held" }, siteText("bundles.earnings-held", "Held: {amount}", { amount: pounds(held.totalPence) })),
        releases.length > 0 ? domEl("li", { "data-earnings": "releases" }, releases.join("; ")) : null,
        domEl(
          "li",
          { "data-earnings": "payable" },
          siteText("bundles.earnings-payable", "Payable: {amount}", { amount: pounds(payable.totalPence) }),
        ),
        domEl("li", { "data-earnings": "paid" }, siteText("bundles.earnings-paid", "Paid: {amount}", { amount: pounds(paid.totalPence) })),
      ];
    }

    // The caller's own commission, credit apart from cash. A form with no money is left out, and nothing
    // shows until the caller has earned something.
    async function fetchCommissionEarnings() {
      try {
        const res = await window.fetchWithIdToken("/api/v1/commission/mine");
        if (!res.ok) return;
        const earnings = await res.json();
        const earned = EARNINGS_FORMS.filter(({ form }) => hasEarnings(earnings[form]));
        document
          .getElementById("commissionEarningsList")
          .replaceChildren(
            ...earned.map(({ form, heading, note }) =>
              domEl(
                "li",
                { "data-earnings-form": form },
                domEl("strong", {}, heading()),
                note ? domEl("p", { class: "hint" }, note()) : null,
                domEl("ul", {}, ...earningsRows(earnings[form])),
              ),
            ),
          );
        document.getElementById("commissionEarnings").hidden = earned.length === 0;
      } catch (err) {
        console.warn("Failed to fetch commission earnings:", err);
      }
    }

    async function fetchMyGeneratedPasses(append) {
      if (!isSignedIn()) return;
      const viewer = await (await import("/lib/services/viewer-settings.js")).fetchViewer();
      if (viewer.account.passGeneration === false) return;

      try {
        let url = "/api/v1/pass/my-passes?limit=50";
        if (append && nextPageKey) {
          url += "&nextPageKey=" + encodeURIComponent(nextPageKey);
        }
        const res = await window.fetchWithIdToken(url);
        const data = await res.json();

        if (!res.ok || !data.passes) return;

        const bundleResponse = await (await import("/lib/services/viewer-settings.js")).fetchBundleResponse();
        const viewerIsOperator =
          viewer.operatorFeatures && (bundleResponse?.bundles ?? []).some((bundle) => bundle.bundleId === "operator" && bundle.allocated);

        const section = document.getElementById("myGeneratedPasses");
        const list = document.getElementById("generatedPassesList");
        const emptyMsg = document.getElementById("generatedPassesEmpty");
        const loadMore = document.getElementById("generatedPassesLoadMore");

        section.style.display = "block";

        if (!append) fetchCommissionEarnings();
        if (!append) list.replaceChildren();
        document.getElementById("generatedPassesTotals")?.remove();

        if (data.passes.length === 0 && !append) {
          hasNoPasses = true;
          document.getElementById("generatedPassesToolbar").hidden = true;
          renderGeneratedPassesEmptyText();
          loadMore.style.display = "none";
          return;
        }

        hasNoPasses = false;
        emptyMsg.style.display = "none";
        document.getElementById("generatedPassesToolbar").hidden = false;
        document.getElementById("passDeleteConfirm")?.remove();

        const catalogue = await readCatalogue();
        data.passes.forEach((pass) => {
          const typeLabel = window.passCard.typeLabel(pass, passCardHelpers);
          const passUrl = `${window.location.origin}/pass.html?pass=${encodeURIComponent(pass.code)}`;
          const isPhysical = pass.passTypeId === "physical-pass";
          const qrPage = isPhysical ? "generate-physical.html" : "generate-digital.html";
          const qrUrl = `${window.location.origin}/passes/${qrPage}?code=${encodeURIComponent(pass.code)}`;
          const qr = window.passCard.qrControls(pass, passUrl, passCardHelpers, { postUrl: window.passCard.marketingPostUrl(pass) });
          const card = domEl(
            "div",
            {
              "data-pass-code": pass.code,
              "class": "service-item bundle-row",
            },
            domEl(
              "div",
              { class: "bundle-row-line" },
              domEl("input", {
                "type": "checkbox",
                "class": "pass-select",
                "data-select-code": pass.code,
                "aria-label": siteText("bundles.pass-select", "Select pass {code}", { code: pass.code }),
              }),
              domEl(
                "div",
                { class: "pass-name" },
                domEl("span", { class: "pass-code" }, pass.code),
                domEl("span", { class: "status-tag" }, typeLabel),
              ),
            ),
            pass.notes ? domEl("div", { class: "bundle-note" }, pass.notes) : null,
            window.passCard.termsEl(pass, catalogue, passCardHelpers),
            pass.heldForReview ? domEl("div", { class: "bundle-note" }, siteText("bundles.pass-on-hold", "on hold for review")) : null,
            pass.figures ? window.passCard.figuresEl(pass.figures, "pass-figures", passCardHelpers) : null,
            qr.link,
            domEl(
              "div",
              { class: "bundle-row-line" },
              ...qr.buttons,
              domEl(
                "a",
                {
                  href: qrUrl,
                  class: "btn btn-small btn-secondary",
                },
                isPhysical
                  ? siteText("bundles.pass-print-designs", "Designs to print")
                  : siteText("bundles.pass-print-qr", "QR code to print"),
              ),
              pass.heldForReview && viewerIsOperator
                ? domEl(
                    "button",
                    {
                      "type": "button",
                      "class": "btn btn-small btn-primary pass-release",
                      "data-pass-code": pass.code,
                    },
                    siteText("bundles.pass-release", "Release"),
                  )
                : null,
              domEl(
                "button",
                {
                  "type": "button",
                  "class": "btn btn-small btn-danger-outline pass-delete",
                  "data-delete-code": pass.code,
                  "aria-label": siteText("bundles.pass-delete", "Delete pass {code}", { code: pass.code }),
                  "title": siteText("bundles.pass-delete-title", "Delete this pass"),
                },
                trashIconEl(),
              ),
            ),
            qr.image,
          );
          list.appendChild(card);
        });

        if (data.totals && data.passes.length > 0) {
          list.appendChild(
            domEl(
              "div",
              { id: "generatedPassesTotals", class: "service-item bundle-row pass-totals" },
              domEl("div", { class: "bundle-row-line" }, domEl("span", { class: "pass-code" }, totalsHeading(data.totals))),
              window.passCard.figuresEl(data.totals, "pass-figures", passCardHelpers),
            ),
          );
        }

        nextPageKey = data.nextPageKey || null;
        loadMore.style.display = nextPageKey ? "block" : "none";

        updatePassSelection();

        if (!append) focusNewlyGeneratedPass();
      } catch (err) {
        console.warn("Failed to fetch my generated passes:", err);
      }
    }

    // Copy link click handler for generated passes
    document.addEventListener("click", async (e) => {
      const btn = e.target.closest(".pass-copy-link");
      if (!btn) return;
      const url = btn.getAttribute("data-pass-url");
      try {
        await navigator.clipboard.writeText(url);
        btn.textContent = siteText("bundles.pass-copied", "Copied!");
        setTimeout(() => {
          btn.textContent = siteText("bundles.pass-copy-link", "Copy Link");
        }, 2000);
      } catch {
        // A browser can refuse the clipboard; the button then keeps its name.
      }
    });

    // Release a pass held for review: the operator lets it run for another thousand uses
    document.addEventListener("click", async (e) => {
      const btn = e.target.closest(".pass-release");
      if (!btn) return;
      btn.disabled = true;
      try {
        const res = await window.fetchWithIdToken("/api/v1/pass/release", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: btn.getAttribute("data-pass-code"), raiseBy: RELEASE_RAISE_BY }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        window.showStatus(
          siteText("bundles.pass-released", "Pass {code} released", { code: btn.getAttribute("data-pass-code") }),
          "success",
        );
        fetchMyGeneratedPasses(false);
      } catch (err) {
        btn.disabled = false;
        window.showStatus(
          siteText("bundles.pass-not-released", "The pass was not released ({message})", { message: err.message }),
          "error",
        );
      }
    });

    // Delete generated passes: one by its trash button, or every ticked pass, each after an in-page confirm.
    function showPassDeleteConfirm(codes, anchor, placement) {
      document.getElementById("passDeleteConfirm")?.remove();
      const one = codes.length === 1;
      const panel = domEl(
        "div",
        {
          "id": "passDeleteConfirm",
          "class": "pass-delete-confirm",
          "role": "group",
          "aria-label": one
            ? siteText("bundles.pass-delete-confirm-one-label", "Confirm delete of pass {code}", { code: codes[0] })
            : siteText("bundles.pass-delete-confirm-many-label", "Confirm delete of {count} passes", { count: codes.length }),
        },
        domEl(
          "p",
          { class: "pass-delete-confirm-text" },
          one
            ? siteText(
                "bundles.pass-delete-confirm-one",
                "Delete pass {code}? The link stops working at once. Their figures stay in your totals.",
                {
                  code: codes[0],
                },
              )
            : siteText(
                "bundles.pass-delete-confirm-many",
                "Delete {count} passes? The links stop working at once. Their figures stay in your totals.",
                { count: codes.length },
              ),
        ),
        domEl(
          "div",
          { class: "bundle-row-line" },
          domEl(
            "button",
            { "type": "button", "class": "btn btn-small btn-danger-outline pass-delete-confirm-yes", "data-pass-codes": codes.join(",") },
            siteText("bundles.pass-delete-yes", "Yes, delete"),
          ),
          domEl(
            "button",
            { type: "button", class: "btn btn-small btn-secondary pass-delete-confirm-keep" },
            siteText("bundles.affiliate-withdraw-keep", "Keep"),
          ),
        ),
      );
      anchor.insertAdjacentElement(placement, panel);
      panel.querySelector(".pass-delete-confirm-yes").focus();
    }

    async function deletePasses(codes) {
      const yes = document.querySelector(".pass-delete-confirm-yes");
      if (yes) yes.disabled = true;
      try {
        const res = await window.fetchWithIdToken("/api/v1/pass/delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ codes }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        const results = body.results || [];
        const deleted = results.filter((result) => result.status === "deleted").length;
        const skipped = results.length - deleted;
        const deletedText =
          deleted === 1
            ? siteText("bundles.deleted-one", "Deleted 1 pass")
            : siteText("bundles.deleted-many", "Deleted {count} passes", { count: deleted });
        const skippedText =
          skipped > 0
            ? siteText("bundles.deleted-skipped", ", {count} not deleted (already deleted or not yours)", { count: skipped })
            : "";
        window.showStatus(`${deletedText}${skippedText}`, deleted > 0 ? "success" : "warning");
        document.getElementById("passDeleteConfirm")?.remove();
        await fetchMyGeneratedPasses(false);
      } catch (err) {
        if (yes) yes.disabled = false;
        window.showStatus(
          siteText("bundles.passes-not-deleted", "The passes were not deleted ({message})", { message: err.message }),
          "error",
        );
      }
    }

    document.addEventListener("click", (e) => {
      const trash = e.target.closest(".pass-delete");
      if (trash) {
        showPassDeleteConfirm([trash.getAttribute("data-delete-code")], trash.closest(".bundle-row"), "beforeend");
        return;
      }
      if (e.target.closest("#deleteSelectedPassesBtn")) {
        const codes = passCheckboxes()
          .filter((box) => box.checked)
          .map((box) => box.getAttribute("data-select-code"));
        if (codes.length > 0) showPassDeleteConfirm(codes, document.getElementById("generatedPassesToolbar"), "afterend");
        return;
      }
      if (e.target.closest(".pass-delete-confirm-keep")) {
        document.getElementById("passDeleteConfirm")?.remove();
        return;
      }
      const yes = e.target.closest(".pass-delete-confirm-yes");
      if (yes) deletePasses(yes.getAttribute("data-pass-codes").split(","));
    });

    document.addEventListener("change", (e) => {
      if (e.target.id === "selectAllPasses") {
        for (const box of passCheckboxes()) box.checked = e.target.checked;
        updatePassSelection();
      } else if (e.target.closest(".pass-select")) {
        updatePassSelection();
      }
    });

    // Load more button
    document.getElementById("loadMorePassesBtn")?.addEventListener("click", () => {
      fetchMyGeneratedPasses(true);
    });

    return { load: fetchMyGeneratedPasses, showEmptyText: renderGeneratedPassesEmptyText };
  }

  window.generatedPasses = { mount };
})();
