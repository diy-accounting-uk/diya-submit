// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/company-tax-accepted-accounts.js
// The accounts of a pair that Companies House accepted from an earlier send, before this one or while the page asked about it.
// The Company Tax Return goes to HMRC with the accounts on the page, so the page says how they differ from those that Companies
// House has, and sends nothing until the person ticks that HMRC is to have them. The state is sending.companiesHouse, whose
// accounts field is the server's comparison.

import { MICRO_PAGE_LINES, SMALL_PAGE_LINES } from "./accounts-page-lines.js";
import { showHeldFiling } from "./companies-house-held-filing.js";

// page-chrome.js gives the text in the reader's language; without it the English stands.
const siteText = (id, english, values) =>
  globalThis.siteText
    ? globalThis.siteText(id, english, values)
    : english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));

const LINES = { ...MICRO_PAGE_LINES, ...SMALL_PAGE_LINES };
const TICK_ID = "sendTheseAccounts";

function amountText(amount) {
  if (amount === null) return siteText("ch.ct.accounts-not-stated", "not stated");
  return `${amount < 0 ? "-" : ""}£${Math.abs(amount).toLocaleString("en-GB")}`;
}

function figureText({ line, year, filed, sent }) {
  const values = { line: LINES[line].label, filed: amountText(filed), sent: amountText(sent) };
  return year === "this"
    ? siteText("ch.ct.accounts-figure-this-year", "{line}, this year: {filed} at Companies House, {sent} on this page", values)
    : siteText("ch.ct.accounts-figure-last-year", "{line}, last year: {filed} at Companies House, {sent} on this page", values);
}

function otherDifferencesText({ figures, hasOtherDifferences }) {
  if (!hasOtherDifferences) return "";
  return figures.length > 0
    ? siteText("ch.ct.accounts-other-too", "Other details or wording of the accounts differ too.")
    : siteText(
        "ch.ct.accounts-other-only",
        "The figures are the same. Other details or the wording differ, such as a name, a date or a note.",
      );
}

const isToTick = (accounts) => Boolean(accounts) && accounts.comparison !== "same";

/**
 * @param {object} page
 * @param {object} page.sending - how far the send has come
 * @param {(id: string) => HTMLElement} page.element
 * @param {Function} page.create
 * @param {() => void} page.lockAccounts
 * @param {() => void} page.openAccounts
 * @param {() => void} page.persistJoint
 * @param {() => void} page.forgetJoint
 */
export function companyTaxAcceptedAccounts({ sending, element, create, lockAccounts, openAccounts, persistJoint, forgetJoint }) {
  const accountsOf = () => sending.companiesHouse?.accounts;
  const isUnticked = () => isToTick(accountsOf()) && !accountsOf().isWanted;

  // Accounts that are to go to HMRC as they stand cannot change after the comparison, and the state stands over a reload.
  function keepAccounts() {
    lockAccounts();
    persistJoint();
  }

  function handleTick(event) {
    accountsOf().isWanted = event.target.checked;
    if (event.target.checked) {
      keepAccounts();
      return;
    }
    forgetJoint();
    openAccounts();
    element("booksImport").hidden = false;
  }

  function comparisonNodes(accounts) {
    const paragraph = (text) => create("p", {}, text);
    const nodes = [];
    if (accounts.comparison === "different") {
      const other = otherDifferencesText(accounts);
      nodes.push(
        paragraph(siteText("ch.ct.accounts-differ", "The accounts on this page are not the same as those that Companies House has.")),
        ...(accounts.figures.length > 0
          ? [create("ul", {}, ...accounts.figures.map((figure) => create("li", {}, figureText(figure))))]
          : []),
        ...(other ? [paragraph(other)] : []),
      );
    } else {
      nodes.push(
        paragraph(
          siteText(
            "ch.ct.accounts-cannot-compare",
            "Submit cannot tell whether the accounts on this page are the same as those that Companies House has, because their receipt holds too little to compare.",
          ),
        ),
      );
    }
    const tick = create("input", { type: "checkbox", id: TICK_ID });
    tick.checked = accounts.isWanted === true;
    tick.addEventListener("change", handleTick);
    nodes.push(
      paragraph(
        siteText(
          "ch.ct.accounts-hmrc-gets",
          "HMRC gets the accounts on this page with the Company Tax Return. To send others, press Back and change them.",
        ),
      ),
      create(
        "div",
        { class: "choice" },
        tick,
        create("label", { for: TICK_ID }, siteText("ch.ct.accounts-tick", "I want HMRC to have the accounts on this page")),
      ),
    );
    return nodes;
  }

  function show() {
    // Accounts that this page sent itself have no comparison, and the result page says where they stand.
    if (!accountsOf()) return;
    const box = element("heldFiling");
    showHeldFiling(box, { submissionNumber: sending.companiesHouse.submissionNumber, outcome: sending.companiesHouse, decided: true });
    if (!isToTick(accountsOf())) return;
    box.className = "outcome";
    box.append(...comparisonNodes(accountsOf()));
  }

  function clear() {
    element("heldFiling").hidden = true;
    element("submitReturnBtn").style.display = "";
  }

  return {
    show,
    clear,
    /** Companies House has the accounts, so the return to HMRC is what is left to send, by the page's own button. */
    take({ outcome, submissionNumber }) {
      element("submitReturnBtn").style.display = "";
      sending.companiesHouse = { ...outcome, submissionNumber };
      sending.taxReturnSent = false;
      show();
      if (!isUnticked()) keepAccounts();
    },
    /** A new review can be of other accounts, so those that nobody ticked are sent and compared again. */
    forgetUnticked() {
      if (isUnticked()) sending.companiesHouse = null;
    },
    /** Whether the send waits for the tick: the page then says so. */
    refuseUnticked() {
      if (!isUnticked()) return false;
      window.showStatus(
        siteText("ch.ct.accounts-tick-first", "Tick that you want HMRC to have the accounts on this page, or press Back and change them."),
        "error",
      );
      document.getElementById(TICK_ID).focus();
      return true;
    },
  };
}
