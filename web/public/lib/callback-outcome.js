// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/callback-outcome.js
// What a callback page says once the service it connects to has answered: the title, the heading and the
// line under it, in place of the words that it is connecting. A page passes them in the reader's language.
// Also what it says when the service sent an error in place of a code: a person who pressed Cancel reads
// that they did not give access, and any other code stays in its technical line. A code that could not be
// exchanged says that the connection failed, with the technical line after it.

(function () {
  // page-chrome.js gives the text in the chosen language; without it the English stands.
  function siteText(id, english, values) {
    if (window.siteText) return window.siteText(id, english, values);
    return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
  }

  /**
   * @param {string} heading
   * @param {string} subtitle
   */
  window.showCallbackOutcome = function (heading, subtitle) {
    document.title = `${heading} - DIY Accounting Submit`;
    document.querySelector("header h1").textContent = heading;
    document.querySelector("header .subtitle").textContent = subtitle;
    const connectingNote = document.querySelector(".auth-panel p");
    if (connectingNote) connectingNote.hidden = true;
  };

  /**
   * Shows an error whose reason is English on every page, so the Welsh page marks the reason for a screen reader.
   * @param {string} text - the whole message, with the reason in it
   * @param {string} reason
   */
  window.showErrorWithEnglishReason = function (text, reason) {
    window.showStatus(text, "error");
    if (window.siteLanguage?.chrome() !== "cy") return;
    const content = [...document.querySelectorAll(".status-message-content")].at(-1);
    const start = text.indexOf(reason);
    const marked = document.createElement("span");
    marked.lang = "en";
    marked.textContent = reason;
    content.replaceChildren(text.slice(0, start), marked, text.slice(start + reason.length));
  };

  /**
   * Shows why the service sent no code.
   * @param {{error: string|null, reason: string, technicalText: string, nextStep?: string}} answer - error: the service's
   *   code; reason: the English in technicalText; nextStep: what the person does after they did not give access
   */
  window.showCallbackError = function ({ error, reason, technicalText, nextStep }) {
    if (error !== "access_denied") {
      window.showErrorWithEnglishReason(technicalText, reason);
      return;
    }
    const notGiven = siteText("widget.callback-access-not-given", "You did not give access. Nothing was sent.");
    window.showStatus(nextStep ? `${notGiven} ${nextStep}` : notGiven, "error");
  };

  /**
   * Shows that the service's code could not be exchanged.
   * @param {string} reason - the technical line, in English
   */
  window.showConnectionFailed = function (reason) {
    const text = siteText("widget.callback-connection-failed", "The connection failed. Nothing was sent. Technical detail: {reason}", {
      reason,
    });
    window.showErrorWithEnglishReason(text, reason);
  };
})();
