// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/vat-nine-boxes.js
// The check of the nine boxes on the VAT return form: the sums of boxes 3 and 5, the limits that HMRC sets for each box,
// the message beside a box that breaks one, and the boxes as the return sends them.

(function () {
  "use strict";

  // page-chrome.js gives the text in the chosen language; without it the English stands.
  function siteText(id, english, values) {
    if (window.siteText) return window.siteText(id, english, values);
    return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
  }

  // Strip commas from numeric input (thousands separators like "1,234.56" → "1234.56")
  function stripCommas(value) {
    return String(value).replace(/,/g, "");
  }

  // Auto-calculation functions for 9-box VAT return
  function calculateTotalVatDue() {
    const box1 = parseFloat(stripCommas(document.getElementById("vatDueSales").value)) || 0;
    const box2 = parseFloat(stripCommas(document.getElementById("vatDueAcquisitions").value)) || 0;
    const total = Math.round((box1 + box2) * 100) / 100;
    document.getElementById("totalVatDue").value = total.toFixed(2);
    calculateNetVatDue();
  }

  function calculateNetVatDue() {
    const box3 = parseFloat(stripCommas(document.getElementById("totalVatDue").value)) || 0;
    const box4 = parseFloat(stripCommas(document.getElementById("vatReclaimedCurrPeriod").value)) || 0;
    const net = Math.round(Math.abs(box3 - box4) * 100) / 100;
    document.getElementById("netVatDue").value = net.toFixed(2);
  }

  // VAT field validation constants (matching HMRC API spec)
  const VAT_MONETARY_MIN = -9999999999999.99;
  const VAT_MONETARY_MAX = 9999999999999.99;
  const NET_VAT_DUE_MIN = 0;
  const NET_VAT_DUE_MAX = 99999999999.99;
  const VAT_WHOLE_MIN = -9999999999999;
  const VAT_WHOLE_MAX = 9999999999999;

  // While true, validation answers without touching the field error messages
  let validationQuiet = false;

  // While an array, the box checks add their problems to it instead of writing them beside the fields
  let errorSink = null;

  // Show field-level error message
  function showFieldError(fieldId, text) {
    const message = asSentence(text);
    const field = document.getElementById(fieldId);
    if (!field || validationQuiet) return;
    if (errorSink) {
      errorSink.push({ input: field, message, passes: () => boxPasses(fieldId) });
      return;
    }

    // Remove existing error
    clearFieldError(fieldId);

    // Add error styling to field
    field.classList.add("input--error");
    field.setAttribute("aria-invalid", "true");

    // Create and insert error message
    const errorId = `${fieldId}-error`;
    const errorEl = document.createElement("p");
    errorEl.id = errorId;
    errorEl.className = "error-message";
    const hiddenLabel = document.createElement("span");
    hiddenLabel.className = "visually-hidden";
    hiddenLabel.textContent = siteText("vat-submit.error-prefix", "Error:");
    errorEl.append(hiddenLabel, ` ${message}`);

    // Update aria-describedby
    const existingDescribedBy = field.getAttribute("aria-describedby") || "";
    if (!existingDescribedBy.includes(errorId)) {
      field.setAttribute("aria-describedby", `${existingDescribedBy} ${errorId}`.trim());
    }

    // Insert error after the input wrapper or input itself
    const wrapper = field.closest(".input-prefix") || field;
    wrapper.insertAdjacentElement("afterend", errorEl);
  }

  // Clear field-level error message
  function clearFieldError(fieldId) {
    const field = document.getElementById(fieldId);
    if (!field || validationQuiet) return;

    field.classList.remove("input--error");
    field.removeAttribute("aria-invalid");

    const errorId = `${fieldId}-error`;
    const errorEl = document.getElementById(errorId);
    if (errorEl) errorEl.remove();

    // Clean up aria-describedby
    const describedBy = field.getAttribute("aria-describedby") || "";
    field.setAttribute("aria-describedby", describedBy.replace(errorId, "").trim());
  }

  // A message can start with the name of a box, which the middle of another message has in small letters.
  const asSentence = (message) => message.charAt(0).toUpperCase() + message.slice(1);

  // The name of each box that a validation message gives.
  const BOX_NAMES = {
    vatDueSales: siteText("vat-submit.box-name-1", "VAT due on sales"),
    vatDueAcquisitions: siteText("vat-submit.box-name-2", "VAT due on acquisitions"),
    vatReclaimedCurrPeriod: siteText("vat-submit.box-name-4", "VAT reclaimed"),
    totalValueSalesExVAT: siteText("vat-submit.box-name-6", "total value of sales"),
    totalValuePurchasesExVAT: siteText("vat-submit.box-name-7", "total value of purchases"),
    totalValueGoodsSuppliedExVAT: siteText("vat-submit.box-name-8", "total value of goods supplied to EU"),
    totalAcquisitionsExVAT: siteText("vat-submit.box-name-9", "total acquisitions from EU"),
  };

  // The message for an empty box, one whole sentence a box, because the Welsh object after "Nodwch"
  // takes a soft mutation ("Nodwch gyfanswm") that the box name keeps after "ar gyfer".
  const ENTER_BOX = {
    vatDueSales: () => siteText("vat-submit.enter-box-1", "Enter the VAT due on sales"),
    vatDueAcquisitions: () => siteText("vat-submit.enter-box-2", "Enter the VAT due on acquisitions"),
    vatReclaimedCurrPeriod: () => siteText("vat-submit.enter-box-4", "Enter the VAT reclaimed"),
    totalValueSalesExVAT: () => siteText("vat-submit.enter-box-6", "Enter the total value of sales"),
    totalValuePurchasesExVAT: () => siteText("vat-submit.enter-box-7", "Enter the total value of purchases"),
    totalValueGoodsSuppliedExVAT: () => siteText("vat-submit.enter-box-8", "Enter the total value of goods supplied to EU"),
    totalAcquisitionsExVAT: () => siteText("vat-submit.enter-box-9", "Enter the total acquisitions from EU"),
  };

  // Validate VAT monetary amount (boxes 1-4)
  function validateVatMonetaryAmount(value, fieldId, fieldLabel) {
    const strValue = stripCommas(String(value).trim());
    if (strValue === "") {
      showFieldError(fieldId, ENTER_BOX[fieldId]());
      return false;
    }

    const num = parseFloat(strValue);
    if (isNaN(num)) {
      showFieldError(fieldId, siteText("vat-submit.valid-number", "Enter a valid number for {label}", { label: fieldLabel }));
      return false;
    }

    if (num < VAT_MONETARY_MIN || num > VAT_MONETARY_MAX) {
      showFieldError(
        fieldId,
        siteText("vat-submit.range-pence", "{label} must be between £-9,999,999,999,999.99 and £9,999,999,999,999.99", {
          label: fieldLabel,
        }),
      );
      return false;
    }

    const decimalParts = strValue.split(".");
    if (decimalParts[1] && decimalParts[1].length > 2) {
      showFieldError(
        fieldId,
        siteText("vat-submit.two-decimals", "{label} must have no more than 2 decimal places", { label: fieldLabel }),
      );
      return false;
    }

    clearFieldError(fieldId);
    return true;
  }

  // Validate net VAT due (box 5)
  function validateNetVatDue(value, fieldId) {
    const num = parseFloat(stripCommas(value));
    if (isNaN(num)) {
      showFieldError(fieldId, siteText("vat-submit.net-valid", "Net VAT due must be a valid number"));
      return false;
    }

    if (num < NET_VAT_DUE_MIN) {
      showFieldError(
        fieldId,
        siteText("vat-submit.net-positive", "Net VAT due must be a positive value (calculated as absolute difference)"),
      );
      return false;
    }

    if (num > NET_VAT_DUE_MAX) {
      showFieldError(fieldId, siteText("vat-submit.net-max", "Net VAT due must be £99,999,999,999.99 or less"));
      return false;
    }

    clearFieldError(fieldId);
    return true;
  }

  // Validate whole pound amount (boxes 6-9)
  function validateVatWholeAmount(value, fieldId, fieldLabel) {
    const strValue = stripCommas(String(value).trim());
    if (strValue === "") {
      showFieldError(fieldId, ENTER_BOX[fieldId]());
      return false;
    }

    const num = parseFloat(strValue);
    if (isNaN(num)) {
      showFieldError(fieldId, siteText("vat-submit.valid-number", "Enter a valid number for {label}", { label: fieldLabel }));
      return false;
    }

    if (!Number.isInteger(num)) {
      showFieldError(fieldId, siteText("vat-submit.whole-pounds", "{label} must be a whole number without pence", { label: fieldLabel }));
      return false;
    }

    if (num < VAT_WHOLE_MIN || num > VAT_WHOLE_MAX) {
      showFieldError(
        fieldId,
        siteText("vat-submit.range-whole", "{label} must be between £-9,999,999,999,999 and £9,999,999,999,999", { label: fieldLabel }),
      );
      return false;
    }

    clearFieldError(fieldId);
    return true;
  }

  // Validate all 9-box fields
  function validateAll9BoxFields() {
    let isValid = true;

    // Boxes 1-4: monetary amounts with 2 decimal places
    isValid = validateVatMonetaryAmount(document.getElementById("vatDueSales").value, "vatDueSales", BOX_NAMES.vatDueSales) && isValid;

    isValid =
      validateVatMonetaryAmount(document.getElementById("vatDueAcquisitions").value, "vatDueAcquisitions", BOX_NAMES.vatDueAcquisitions) &&
      isValid;

    isValid =
      validateVatMonetaryAmount(
        document.getElementById("vatReclaimedCurrPeriod").value,
        "vatReclaimedCurrPeriod",
        BOX_NAMES.vatReclaimedCurrPeriod,
      ) && isValid;

    // Box 5: net VAT due (calculated, but validate anyway)
    isValid = validateNetVatDue(document.getElementById("netVatDue").value, "netVatDue") && isValid;

    // Boxes 6-9: whole pound amounts
    isValid =
      validateVatWholeAmount(
        document.getElementById("totalValueSalesExVAT").value,
        "totalValueSalesExVAT",
        BOX_NAMES.totalValueSalesExVAT,
      ) && isValid;

    isValid =
      validateVatWholeAmount(
        document.getElementById("totalValuePurchasesExVAT").value,
        "totalValuePurchasesExVAT",
        BOX_NAMES.totalValuePurchasesExVAT,
      ) && isValid;

    isValid =
      validateVatWholeAmount(
        document.getElementById("totalValueGoodsSuppliedExVAT").value,
        "totalValueGoodsSuppliedExVAT",
        BOX_NAMES.totalValueGoodsSuppliedExVAT,
      ) && isValid;

    isValid =
      validateVatWholeAmount(
        document.getElementById("totalAcquisitionsExVAT").value,
        "totalAcquisitionsExVAT",
        BOX_NAMES.totalAcquisitionsExVAT,
      ) && isValid;

    return isValid;
  }

  // Whether one box now meets its rules, checked without writing beside the field.
  function boxPasses(fieldId) {
    const value = document.getElementById(fieldId).value;
    validationQuiet = true;
    try {
      if (fieldId === "netVatDue") return validateNetVatDue(value, fieldId);
      if (["vatDueSales", "vatDueAcquisitions", "vatReclaimedCurrPeriod"].includes(fieldId)) {
        return validateVatMonetaryAmount(value, fieldId, BOX_NAMES[fieldId]);
      }
      return validateVatWholeAmount(value, fieldId, BOX_NAMES[fieldId]);
    } finally {
      validationQuiet = false;
    }
  }

  function boxesAreValid() {
    validationQuiet = true;
    try {
      return validateAll9BoxFields();
    } finally {
      validationQuiet = false;
    }
  }

  // Collect 9-box VAT data from form
  function collect9BoxData() {
    return {
      vatDueSales: parseFloat(stripCommas(document.getElementById("vatDueSales").value)) || 0,
      vatDueAcquisitions: parseFloat(stripCommas(document.getElementById("vatDueAcquisitions").value)) || 0,
      totalVatDue: parseFloat(stripCommas(document.getElementById("totalVatDue").value)) || 0,
      vatReclaimedCurrPeriod: parseFloat(stripCommas(document.getElementById("vatReclaimedCurrPeriod").value)) || 0,
      netVatDue: parseFloat(stripCommas(document.getElementById("netVatDue").value)) || 0,
      totalValueSalesExVAT: Math.round(parseFloat(stripCommas(document.getElementById("totalValueSalesExVAT").value)) || 0),
      totalValuePurchasesExVAT: Math.round(parseFloat(stripCommas(document.getElementById("totalValuePurchasesExVAT").value)) || 0),
      totalValueGoodsSuppliedExVAT: Math.round(parseFloat(stripCommas(document.getElementById("totalValueGoodsSuppliedExVAT").value)) || 0),
      totalAcquisitionsExVAT: Math.round(parseFloat(stripCommas(document.getElementById("totalAcquisitionsExVAT").value)) || 0),
      finalised: true,
    };
  }

  /**
   * What is wrong with the boxes, for the form's list of errors. Nothing is written beside them.
   * @returns {{input: HTMLInputElement, message: string, passes: () => boolean}[]}
   */
  function boxProblems() {
    const problems = [];
    errorSink = problems;
    try {
      validateAll9BoxFields();
    } finally {
      errorSink = null;
    }
    return problems;
  }

  // Boxes 3 and 5 follow the boxes that they are worked out from, and a box is checked as the reader leaves it.
  function watchBoxes() {
    for (const [ids, sum, validate] of [
      [["vatDueSales", "vatDueAcquisitions"], calculateTotalVatDue, validateVatMonetaryAmount],
      [["vatReclaimedCurrPeriod"], calculateNetVatDue, validateVatMonetaryAmount],
      [
        ["totalValueSalesExVAT", "totalValuePurchasesExVAT", "totalValueGoodsSuppliedExVAT", "totalAcquisitionsExVAT"],
        null,
        validateVatWholeAmount,
      ],
    ]) {
      for (const id of ids) {
        const input = document.getElementById(id);
        if (!input) continue;
        if (sum) input.addEventListener("input", sum);
        input.addEventListener("blur", () => validate(input.value, id, BOX_NAMES[id]));
      }
    }
  }

  window.vatNineBoxes = { stripCommas, calculateTotalVatDue, boxProblems, boxesAreValid, collect9BoxData, watchBoxes };
})();
