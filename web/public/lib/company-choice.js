// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/company-choice.js
// A company number field that takes a name too: whether what the reader typed is a number, and the list of the
// companies that a name finds on the register, each a button that gives its number.

import { companyLookupFailureText } from "./company-lookup-failure.js";

function siteText(id, english, values) {
  if (globalThis.siteText) return globalThis.siteText(id, english, values);
  return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
}

/**
 * Whether the text is a company number or an attempt at one: digits alone, or the one or two letters of a register
 * and then four digits or more, with the letters that end a registered society's number.
 * @param {string} text
 * @returns {boolean}
 */
export function isCompanyNumber(text) {
  return /^(?:\d+|[A-Z]{1,2}\d{4,}[A-Z]{0,2})$/i.test(String(text).trim());
}

function matchCountText(name, { items, totalResults }) {
  if (items.length === 0) {
    return siteText(
      "ch.company-choice.none",
      "Companies House has no company that matches “{name}”. Check the name, or enter the number.",
      {
        name,
      },
    );
  }
  if (totalResults > items.length) {
    return siteText(
      "ch.company-choice.first",
      "The first {count} companies that match “{name}”. Choose one, or enter more of the name to find others.",
      { count: items.length, name },
    );
  }
  if (items.length === 1)
    return siteText("ch.company-choice.one", "{count} company matches “{name}”. Choose it to go on.", { count: 1, name });
  return siteText("ch.company-choice.many", "{count} companies match “{name}”. Choose one.", { count: items.length, name });
}

function choiceButton({ title, companyNumber, companyStatus }, choose) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn-secondary";
  const status = companyStatus ? `, ${window.companiesHouseLabels.companyStatusLabel(companyStatus)}` : "";
  button.textContent = `${title} (${companyNumber})${status}`;
  button.addEventListener("click", () => choose(companyNumber));
  return button;
}

/**
 * The list of companies under a company number field.
 * @param {HTMLElement} container - holds a role="status" paragraph and a list
 * @param {(companyNumber: string) => void} choose - what a press on a company does
 * @returns {{show: (name: string, results: {items: object[], totalResults: number}) => void, clear: () => void}}
 */
export function companyChoice(container, choose) {
  const said = container.querySelector("[role=status]");
  const list = container.querySelector("ul");
  function fill(text, items) {
    said.textContent = text;
    list.replaceChildren(
      ...items.map((item) => {
        const row = document.createElement("li");
        row.append(choiceButton(item, choose));
        return row;
      }),
    );
    list.hidden = items.length === 0;
  }
  return {
    show: (name, results) => fill(matchCountText(name, results), results.items),
    clear: () => fill("", []),
  };
}

/** Says why a search by name failed. The search route refuses a name of one character. */
export function showCompanySearchFailure(showStatus, error, name) {
  console.error("Failed to search for the company:", error);
  const text =
    error?.status === 400
      ? siteText("ch.company-choice.too-short", "Enter at least 2 characters of the company's name, or its number.")
      : companyLookupFailureText(error, name);
  showStatus(text, "error");
}
