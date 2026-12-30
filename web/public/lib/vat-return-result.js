// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// web/public/lib/vat-return-result.js
// The result of a VAT return that HMRC took, on the page that sent it: HMRC's references, the period, the figures and
// where they came from, the link to the stored receipt, and the ways to pay.

(function () {
  "use strict";

  // page-chrome.js gives the text in the chosen language; without it the English stands.
  function siteText(id, english, values) {
    if (window.siteText) return window.siteText(id, english, values);
    return english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));
  }

  function setReceiptReference(elementId, value) {
    const reference = document.getElementById(elementId);
    const hasValue = value !== undefined && value !== null && String(value).trim() !== "";
    reference.textContent = hasValue ? String(value).trim() : "";
    reference.closest(".receipt-item").style.display = hasValue ? "" : "none";
  }

  // Where the figures came from, as the return was sent: the same line the receipts page shows.
  async function showFillSource(fillSource, { vatStatement, dateText }) {
    (await vatStatement()).showFiledRecords(fillSource);
    const { vatDaysOutsideText, vatFillSourceText, vatNotRefundsText } = await import("./vat-return-record.js");
    const rows = {
      filedFillSource: vatFillSourceText(fillSource, dateText),
      filedDaysOutside: vatDaysOutsideText(fillSource, dateText),
      filedNotRefunds: vatNotRefundsText(fillSource),
    };
    Object.entries(rows).forEach(([id, text]) => {
      document.getElementById(id).textContent = text;
      document.getElementById(`${id}Item`).style.display = text ? "" : "none";
    });
  }

  async function showFiledFigures(filed) {
    const { VAT_BOXES, vatBoxPounds } = await import("./vat-box-labels.js");
    const rows = document.getElementById("filedFigures");
    rows.replaceChildren();
    for (const { box, field, label } of VAT_BOXES) {
      const raw = filed[field];
      if (raw === undefined || raw === null || raw === "") continue;
      const row = document.createElement("div");
      row.className = "receipt-item";
      const name = document.createElement("span");
      name.textContent = siteText("vat.box-row", "Box {box}: {label}", { box, label });
      const value = document.createElement("span");
      value.className = "receipt-figure";
      value.textContent = vatBoxPounds(box, raw);
      row.append(name, value);
      rows.appendChild(row);
    }
  }

  // The period and the figures filed, from what the customer submitted, so the receipt answers
  // "which return did I just file" without opening the form again.
  function showFiledReturn(filed, page) {
    const { dateText } = page;
    const filedSection = document.getElementById("filedReturn");
    if (!filedSection || !filed) return;
    const period =
      filed.periodStart && filed.periodEnd
        ? siteText("widget.date-range", "{start} to {end}", {
            start: dateText(filed.periodStart),
            end: dateText(filed.periodEnd),
          })
        : "";
    document.getElementById("filedPeriod").textContent = period;
    document.getElementById("filedPeriodItem").style.display = period ? "" : "none";
    document.getElementById("filedVrn").textContent = filed.vatNumber || "";
    showFillSource(filed.fillSource, page);
    showFiledFigures(filed);
    filedSection.style.display = "";
  }

  // HMRC has the return and Submit holds no receipt for it: the page is the only record, or HMRC's own list is.
  function showReceiptMissing(isMissing, { formBundleNumber } = {}) {
    const note = document.getElementById("receiptMissingNote");
    note.hidden = !isMissing;
    if (!isMissing) return;
    note.textContent = formBundleNumber
      ? siteText(
          "vat-submit.receipt-missing",
          "HMRC has your return, but Submit could not store the receipt. Print this page or write down the form bundle number.",
        )
      : siteText(
          "vat-submit.receipt-missing-no-reference",
          "HMRC has your return, but its form bundle number did not reach Submit, so there is no receipt. Your VAT obligations show the date HMRC received the return.",
        );
  }

  // The link below the receipt opens the stored receipt of this return when the answer names it.
  function showReceiptLink(receiptId) {
    const link = document.getElementById("receiptLink");
    if (!link) return;
    // A later return on the same page that names no stored receipt links all the receipts again.
    link.dataset.allReceiptsHref ??= link.getAttribute("href");
    link.dataset.allReceiptsText ??= link.textContent;
    if (!receiptId) {
      link.href = link.dataset.allReceiptsHref;
      link.textContent = link.dataset.allReceiptsText;
      return;
    }
    link.href = `../receipt/receipts.html?${new URLSearchParams({ receipt: receiptId + ".json" })}`;
    link.textContent = siteText("vat-submit.see-this-receipt", "See this receipt");
  }

  // Below the receipt: the ways to pay when the return pays HMRC, with the box 5 amount, or what
  // HMRC owes when it is a repayment. Box 5 is the size of the difference, so the direction comes
  // from box 3 against box 4. The receipt is gone when the page reloads, so a payment's back page is
  // the stored receipts page. When HMRC collects by Direct Debit the panel says so in place of the
  // pay now button.
  async function showPaymentAfterReceipt(receipt, filed) {
    let holder = document.getElementById("receiptWaysToPay");
    if (!holder) {
      holder = document.createElement("div");
      holder.id = "receiptWaysToPay";
      document.getElementById("receiptDisplay").appendChild(holder);
    }
    holder.replaceChildren();
    if (!filed?.vatNumber) return;
    const totalVatDue = Number(filed.totalVatDue);
    const reclaimed = Number(filed.vatReclaimedCurrPeriod);
    const amountInPence = Math.round(Math.abs(Number(filed.netVatDue)) * 100);
    if (!Number.isFinite(totalVatDue) || !Number.isFinite(reclaimed) || !Number.isFinite(amountInPence) || amountInPence === 0) return;
    try {
      const widget = await import("../widgets/vat-ways-to-pay.js");
      if (reclaimed > totalVatDue) {
        if (!(await widget.isPaymentListed(widget.VAT_PAYMENT_ACTIVITY))) return;
        const owed = document.createElement("p");
        owed.className = "vat-repayment-owed";
        owed.textContent = siteText("vat-submit.hmrc-owes-you", "HMRC owes you {amount}.", {
          amount: window.formatGbp(amountInPence / 100),
        });
        holder.appendChild(owed);
        return;
      }
      await widget.renderWaysToPay(holder, {
        taxRegime: "Vat",
        reference: filed.vatNumber,
        amountInPence,
        backPath: "hmrc/receipt/receipts.html",
        directDebit: receipt.paymentIndicator === "DD",
      });
    } catch (error) {
      console.error("The ways to pay could not be shown", error);
    }
  }

  /**
   * Shows HMRC's answer in place of the form.
   * @param {object} response - the receipt, or {receipt, receiptId, receiptMissing} as Submit answers it
   * @param {object} [filed] - the return as it was sent
   * @param {{vatStatement: () => Promise<object>, dateText: (isoDate: string) => string}} page - the page's load of
   *   lib/vat-statement.js, and how it writes a date
   */
  function show(response, filed, page) {
    console.log("Page display transition: Displaying receipt and hiding form", response);
    // Hide the form
    document.getElementById("vatForm").style.display = "none";
    // A refusal shown before this filing is not about the return the receipt records.
    document.getElementById("failureDetail")?.remove();

    // Handle both direct receipt object and wrapped response (from module's submitVat)
    const receipt = response.receipt ?? response;

    // GA4: submit_vat_return when a VAT return is successfully submitted
    if (typeof window.gtag === "function") {
      window.gtag("event", "submit_vat_return", {
        transaction_id: receipt.formBundleNumber || "",
        fill_source: filed?.fillSource?.route || "typed",
        value: 0,
        currency: "GBP",
        items: [
          {
            item_id: "vat-return",
            item_name: "VAT Return",
            price: 0,
            currency: "GBP",
          },
        ],
      });
    }

    // Format and display the processing date and the references HMRC returned. A reference
    // HMRC did not return (a charge reference on a repayment) hides its row.
    document.getElementById("processingDate").textContent = window.HmrcDisplayFormat.formatDateTime(receipt.processingDate);
    setReceiptReference("formBundleNumber", receipt.formBundleNumber);
    setReceiptReference("chargeRefNumber", receipt.chargeRefNumber);

    showFiledReturn(filed, page);
    showReceiptLink(response.receiptId);
    showReceiptMissing(response.receiptMissing === true, receipt);
    showPaymentAfterReceipt(receipt, filed);

    // Show the receipt, with the way back to the form below it
    const receiptDisplay = document.getElementById("receiptDisplay");
    receiptDisplay.style.display = "block";
    const toggleButtons = document.querySelector(".form-toggle-buttons");
    if (toggleButtons) receiptDisplay.after(toggleButtons);
    document.getElementById("cancelRequestBtn").style.display = "none";
    // The form that the reader pressed Submit at the foot of is gone, so the screen can stand below the whole receipt.
    window.handoffArrival.bringIntoView(receiptDisplay.querySelector("h3"), { toStartOf: receiptDisplay });
  }

  window.vatReturnResult = { show };
})();
