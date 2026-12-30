// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import {
  calculationCopyHtml,
  declarationCopyHtml,
  mountCopy,
  formatLongDate,
  formatNino,
  businessLabel,
} from "../../lib/itsa-calculation-record.js";

// page-chrome.js gives the text in the reader's language; without it (in a unit test) the English stands.
const siteText = (id, english, values) =>
  window.siteText
    ? window.siteText(id, english, values)
    : english.replace(/\{([a-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));

window.CarriedIdentifiers.buildTaxYearSelect(document.getElementById("taxYear"));
window.CarriedIdentifiers.bind("nino", document.getElementById("nino"));
window.CarriedIdentifiers.bind("taxYear", document.getElementById("taxYear"));
window.CarriedIdentifiers.bind("calculationId", document.getElementById("calculationId"));

let retrievedCalculation = null;
let retrievedNino = "";
let retrievedTaxYear = "";
let retrievedCalculationId = "";
// The calculation that the link named, and the type that the person asked HMRC for: {calculationId, calculationType}.
let linkedCalculation = {};
let requestedCalculationType = "";

function initializePage() {
  window.showHmrcStatusForService(
    siteText(
      "itsa.status-sandbox-text",
      "This runs against HMRC's sandbox. Nothing you send reaches your real HMRC record. Production waits on HMRC's recognition of our software after its 2027 update.",
    ),
  );
  window.showSyntheticIndicatorForAccount();

  const devSection = document.getElementById("developerSection");
  function updateDeveloperSectionVisibility() {
    const developerModeEnabled = sessionStorage.getItem("showDeveloperOptions") === "true";
    if (devSection) devSection.style.display = developerModeEnabled ? "block" : "none";
  }
  updateDeveloperSectionVisibility();
  window.addEventListener("developer-mode-changed", updateDeveloperSectionVisibility);

  // Carry nino/taxYear/calculationId over from the Tax Calculation page's "Continue to
  // Final Declaration" link, so what the customer confirmed there is what loads here.
  const params = new URLSearchParams(window.location.search);
  if (params.get("nino")) document.getElementById("nino").value = params.get("nino").toUpperCase();
  if (params.get("taxYear")) document.getElementById("taxYear").value = params.get("taxYear");
  if (params.get("calculationId")) document.getElementById("calculationId").value = params.get("calculationId");
  // Carried from the Tax Calculation page, which already confirmed intent-to-finalise -
  // HMRC's sandbox retrieve response is a fixed example unrelated to what was actually
  // triggered, so its own calculationType can't be trusted for a calculation reached this
  // way. A calculationId typed in directly carries no such confirmation, so this stays
  // empty and the check below falls back to HMRC's retrieved metadata.
  requestedCalculationType = params.get("calculationType") || "";
  linkedCalculation = { calculationId: params.get("calculationId"), calculationType: requestedCalculationType };

  document.getElementById("declarationTick").addEventListener("change", updateSubmitEnabled);
  // submission-cost.js marks the button when the account has too few tokens, and turns it on again itself when it has enough.
  new MutationObserver(updateSubmitEnabled).observe(document.getElementById("submitDeclarationBtn"), {
    attributeFilter: ["data-submission-cost-blocked"],
  });
}

let isDeclaring = false;

// The one place that turns the submit button on. It stays disabled until the declaration is ticked - what the customer
// agreed to on screen and what gets sent to HMRC must be the same thing - and while the account has too few tokens.
function updateSubmitEnabled() {
  const ticked = document.getElementById("declarationTick").checked;
  const hasTotal = isAmount(retrievedCalculation?.calculation?.taxCalculation?.totalIncomeTaxAndNicsDue);
  const isFinaliseType = (requestedCalculationType || retrievedCalculation?.metadata?.calculationType) === "intent-to-finalise";
  const button = document.getElementById("submitDeclarationBtn");
  const hasTokens = button.dataset.submissionCostBlocked !== "true";
  button.disabled = isDeclaring || !(ticked && isFinaliseType && hasTotal && hasTokens);
}

async function runRetrieveCalculation(nino, taxYear, calculationId, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId) {
  const govClientHeaders = await getGovClientHeaders();
  return await getCalculation(
    nino,
    taxYear,
    calculationId,
    hmrcGrantId,
    govClientHeaders,
    runFraudPreventionHeaderValidation,
    testScenario,
  );
}

// answers says where the declaration stands if the submission fails: still on the page, or to be made again.
async function runSubmitDeclaration(declarationDetails, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId, answers) {
  return await window.fileWithHmrc(
    {
      isSentOnce: true,
      sending: siteText("itsa-final.narrate-sending", "Sending the final declaration to HMRC..."),
      notSent: siteText("itsa-final.failure-not-sent", "HMRC has not got the final declaration."),
      answers,
    },
    async () =>
      postFinalDeclaration(declarationDetails, hmrcGrantId, await getGovClientHeaders(), runFraudPreventionHeaderValidation, testScenario),
  );
}

const TAX_BREAKDOWN_VALUE_IDS = {
  "taxCalculation.incomeTax.totalIncomeTaxDue": "incomeTaxAmount",
  "taxCalculation.nics.totalNic": "nicsAmount",
  "taxCalculation.totalTaxDeducted": "totalTaxDeductedAmount",
};

const CALCULATION_LINKS = [
  { href: "taxCalculation.html", text: siteText("itsa-final.calculate-again", "Calculate again") },
  { href: "lossesAndClaims.html", text: siteText("itsa.link-losses", "Check your losses and claims") },
];

const DECLARATION_LINKS = [
  { href: "../receipt/receipts.html", text: siteText("itsa-final.your-receipts", "Your receipts") },
  { href: "dashboard.html", text: siteText("itsa.link-back", "Back to Income Tax") },
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function breakdownRowsOf(calc) {
  return HmrcFieldTable.taxCalculationRows(calc).map((row) => ({ ...row, valueId: TAX_BREAKDOWN_VALUE_IDS[row.field] }));
}

function isAmount(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function displayCalculation(calculation) {
  retrievedCalculation = calculation;
  const calc = calculation?.calculation && typeof calculation.calculation === "object" ? calculation.calculation : {};
  const breakdownRows = breakdownRowsOf(calc);
  const allowanceRows = HmrcFieldTable.allowanceRows(calc.allowancesAndDeductions);
  mountCopy(
    document.getElementById("calculationCopy"),
    calculationCopyHtml({
      calculation,
      nino: retrievedNino,
      taxYear: retrievedTaxYear,
      calculationType: requestedCalculationType || calculation?.metadata?.calculationType,
      breakdownRows,
      allowanceRows,
      links: CALCULATION_LINKS,
    }),
  );
  HmrcFieldTable.mountFieldKey(document.getElementById("fieldKey"), [...breakdownRows, ...allowanceRows]);

  document.getElementById("hmrcAssistUnacknowledged").hidden = !window.hmrcAssistMessages.unacknowledgedFor(
    "itsa",
    calculation?.metadata?.calculationId,
  );

  // The final declaration only ever confirms an intent-to-finalise calculation - anything
  // else (an in-year estimate, say) is refused here rather than sent to HMRC. Prefer the
  // type carried from the Tax Calculation page (see initializePage) over HMRC's own
  // retrieved metadata, which the sandbox's default scenario echoes as a fixed example.
  const effectiveCalculationType = requestedCalculationType || calculation?.metadata?.calculationType;
  const notReady = document.getElementById("notReadyForDeclaration");
  const declarationSection = document.getElementById("declarationSection");
  if (effectiveCalculationType !== "intent-to-finalise") {
    notReady.textContent = effectiveCalculationType
      ? siteText(
          "itsa-final.not-intent",
          "This calculation is a {type} calculation, not an intent to finalise. Request a final calculation before declaring.",
          { type: effectiveCalculationType },
        )
      : siteText(
          "itsa-final.not-intent-unknown",
          "This calculation is a different calculation, not an intent to finalise. Request a final calculation before declaring.",
        );
    notReady.style.display = "block";
    declarationSection.style.display = "none";
  } else if (!isAmount(calc.taxCalculation?.totalIncomeTaxAndNicsDue)) {
    notReady.textContent = siteText(
      "itsa-final.no-total",
      "HMRC's calculation gives no total for Income Tax and National Insurance, so there is nothing to declare yet. Request a fresh calculation.",
    );
    notReady.style.display = "block";
    declarationSection.style.display = "none";
  } else {
    notReady.style.display = "none";
    declarationSection.style.display = "block";
  }
  updateSubmitEnabled();
}

// A 404 from the losses and claims retrieve means HMRC holds no claim for this business
// and tax year - the absence this page checks for, not an error the customer needs to
// see. Any other failure is swallowed the same way: a business list is worth showing even
// if one business's loss position could not be read.
async function fetchClaims(nino, businessId, taxYear, hmrcGrantId) {
  try {
    const govClientHeaders = await getGovClientHeaders();
    const result = await getLossesAndClaims(nino, businessId, taxYear, hmrcGrantId, govClientHeaders, false, null, {
      pollInBackground: true,
    });
    return result?.claims || null;
  } catch (error) {
    return null;
  }
}

async function fetchTaxLiabilityAdjustments(nino, taxYear, hmrcGrantId) {
  try {
    const govClientHeaders = await getGovClientHeaders();
    const result = await getTaxLiabilityAdjustments(nino, taxYear, hmrcGrantId, govClientHeaders, false, null, {
      pollInBackground: true,
    });
    return result?.carryBackLossesDecrease ? result : null;
  } catch (error) {
    return null;
  }
}

function describeClaims(claims) {
  if (!claims) return siteText("itsa-final.no-claim", "No claim recorded");
  const parts = [];
  if (claims.carryForward) parts.push(siteText("itsa-final.carry-forward", "carry forward"));
  if (claims.carrySideways) parts.push(siteText("itsa-final.carry-sideways", "carry sideways"));
  if (claims.carryBack) parts.push(siteText("itsa-final.carry-back", "carry back"));
  return parts.length > 0
    ? siteText("itsa-final.claimed", "Claimed: {claims}", { claims: parts.join(", ") })
    : siteText("itsa-final.no-claim", "No claim recorded");
}

// Lists every business HMRC counted in this calculation - the gap this page exists to
// catch is a business the customer has that HMRC did not count, so the list comes from
// HMRC's own inputs, never from a page the customer visited earlier. Against each business
// it shows what the losses and claims retrieve answered, so a business whose calculation
// shows a loss with no claim recorded is visible before the tick, not after.
async function displayBusinessesAndLossPositions(calculation, nino, taxYear, hmrcGrantId) {
  const container = document.getElementById("businessesList");
  const businesses = (calculation?.inputs?.incomeSources?.businessIncomeSources || []).filter(
    (entry) => entry && typeof entry === "object",
  );

  if (businesses.length === 0) {
    container.replaceChildren(el("p", "no-data", siteText("itsa-final.no-businesses", "HMRC counted no businesses in this calculation.")));
    document.getElementById("taxLiabilityAdjustmentLine").textContent = "";
    document.getElementById("unclaimedLossWarning").style.display = "none";
    return;
  }

  container.replaceChildren(el("p", "hint", siteText("itsa-final.loading-losses", "Loading the loss position for each business...")));
  document.getElementById("taxLiabilityAdjustmentLine").textContent = siteText(
    "itsa-final.tla-loading",
    "Checking for a tax liability adjustment...",
  );

  const profitAndLossByBusiness = {};
  (calculation?.calculation?.businessProfitAndLoss || []).forEach((entry) => {
    if (entry && typeof entry === "object") profitAndLossByBusiness[entry.incomeSourceId] = entry;
  });

  const rows = await Promise.all(
    businesses.map(async (business) => {
      const profitAndLoss = profitAndLossByBusiness[business.incomeSourceId] || {};
      const hasLoss = Number(profitAndLoss.netLoss || 0) > 0 || Number(profitAndLoss.adjustedIncomeTaxLoss || 0) > 0;
      const checkable = typeof business.incomeSourceId === "string" && business.incomeSourceId !== "";
      const claims = checkable ? await fetchClaims(nino, business.incomeSourceId, taxYear, hmrcGrantId) : null;
      return { business, hasLoss, claims, checkable };
    }),
  );

  const anyUnclaimedLoss = rows.some((row) => row.checkable && row.hasLoss && !row.claims);

  const headerRow = document.createElement("tr");
  const periodEndHeading = siteText("itsa-final.latest-period-end", "Latest period end date");
  const lossHeading = siteText("itsa-final.loss-position", "Loss position");
  for (const heading of [siteText("itsa.business", "Business"), periodEndHeading, lossHeading]) {
    const cell = el("th", "", heading);
    cell.scope = "col";
    headerRow.append(cell);
  }
  const thead = document.createElement("thead");
  thead.append(headerRow);

  const tbody = document.createElement("tbody");
  rows.forEach(({ business, hasLoss, claims, checkable }) => {
    const cellText = !checkable
      ? siteText("itsa-final.not-checked", "Not checked: HMRC gave no business ID")
      : hasLoss && !claims
        ? siteText("itsa-final.loss-no-claim", "Loss shown, no claim recorded")
        : describeClaims(claims);
    const businessCell = el(
      "th",
      "",
      businessLabel({ incomeSourceType: business.incomeSourceType, incomeSourceId: business.incomeSourceId }),
    );
    businessCell.scope = "row";
    const periodEndCell = el("td", "", formatLongDate(business.latestPeriodEndDate) || HmrcFieldTable.formatIsoDate(null));
    periodEndCell.dataset.label = periodEndHeading;
    const lossCell = document.createElement("td");
    lossCell.dataset.label = lossHeading;
    if (checkable && hasLoss && !claims) lossCell.append(el("strong", "", cellText ?? ""));
    else lossCell.textContent = cellText ?? "";
    const row = document.createElement("tr");
    row.append(businessCell, periodEndCell, lossCell);
    tbody.append(row);
  });

  const table = el("table", "results-table");
  table.append(thead, tbody);
  container.replaceChildren(table);

  document.getElementById("unclaimedLossWarning").style.display = anyUnclaimedLoss ? "block" : "none";

  const taxLiabilityAdjustments = await fetchTaxLiabilityAdjustments(nino, taxYear, hmrcGrantId);
  document.getElementById("taxLiabilityAdjustmentLine").textContent = taxLiabilityAdjustments
    ? siteText("itsa-final.tla-recorded", "A tax liability adjustment is recorded for this tax year.")
    : siteText("itsa-final.tla-none", "No tax liability adjustment is recorded for this tax year.");
}

// The declaration as made: the figures the customer confirmed, the calculation id, and the time
// the receipt carries. After an HMRC sign-in redirect the page no longer holds the calculation,
// so the copy then carries the total that was sent and the calculation id.
// The result states what HMRC accepted (the tax year, the calculation declared, the total due, HMRC's
// references and the stored receipt) above the copy of the calculation.
async function showDeclarationCopy(declarationDetails, result) {
  const { renderItsaFilingResult } = await import("../../lib/itsa-filing-result.js");
  const panel = renderItsaFilingResult(document.getElementById("finalDeclarationResults"), {
    heading: siteText("itsa.result-final-declaration-filed", "Final declaration filed"),
    filed:
      declarationDetails.calculationType === "confirm-amendment"
        ? siteText("itsa.result-filed-amended-return", "Amended Self Assessment return for the tax year")
        : siteText("itsa.result-filed-return", "Self Assessment return for the tax year"),
    filing: { ...declarationDetails, nino: formatNino(declarationDetails.nino) },
    result,
    figures: [
      {
        label: siteText("itsa.result-total-due", "Income Tax and National Insurance due"),
        amount: declarationDetails.totalIncomeTaxAndNicsDue,
      },
    ],
  });
  // The panel's h3 stands straight under the page's h1, so it takes the level between them and keeps its look.
  panel.querySelector("h3").setAttribute("aria-level", "2");
  const held = retrievedCalculation?.calculation ? retrievedCalculation : null;
  const calculation = held || {
    metadata: { calculationId: declarationDetails.calculationId },
    calculation: { taxCalculation: { totalIncomeTaxAndNicsDue: declarationDetails.totalIncomeTaxAndNicsDue } },
  };
  const receiptId = typeof result?.receiptId === "string" ? result.receiptId : "";
  const filedAt = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)-/.exec(receiptId)?.[1] || new Date().toISOString();
  mountCopy(
    document.getElementById("declarationCopy"),
    declarationCopyHtml({
      calculation,
      nino: declarationDetails.nino,
      taxYear: declarationDetails.taxYear,
      calculationId: declarationDetails.calculationId,
      filedAt,
      breakdownRows: held ? breakdownRowsOf(held.calculation) : [],
      links: DECLARATION_LINKS,
    }),
  );
  // The panel above has a navigation of the copy's default name, and a screen reader lists the two by name.
  document
    .querySelector("#declarationCopy .customer-copy-links")
    .setAttribute("aria-label", siteText("itsa-final.copy-links", "Your receipts and Income Tax"));
}

async function ensureAuthorizedThen(pendingKey, pendingValue, scope, run) {
  if ((await window.EntitlementStatus?.activityBundleHeld()) === false) {
    window.EntitlementStatus.showPassNeeded("hmrc");
    return;
  }
  const hmrcGrantId = window.hmrcScopeCheck.storedGrantId();
  const scopeSufficient = hmrcGrantId && window.hmrcScopeCheck ? await window.hmrcScopeCheck.isTokenSufficient() : !!hmrcGrantId;

  if (!scopeSufficient) {
    try {
      if (hmrcGrantId && window.hmrcScopeCheck) window.hmrcScopeCheck.clearHmrcToken();
      showLoading();
      showStatus(siteText("widget.hmrc-auth-starting", "Initiating HMRC authentication..."), "info");
      const state = generateRandomState();
      const hmrcAccount = await window.readHmrcAccount();
      window.hmrcScopeCheck.holdForSignIn(pendingKey, pendingValue, state);
      sessionStorage.setItem("currentActivity", `${location.pathname}`);
      const oauthScope = window.hmrcScopeCheck ? await window.hmrcScopeCheck.getOAuthScopeString() : scope;
      const authResponseUrl = await window.authUrlBuilder.buildHmrcAuthUrl(state, oauthScope, hmrcAccount || "live");
      try {
        window.__correlation?.prepareRedirect?.();
      } catch {}
      window.location.href = authResponseUrl;
    } catch (error) {
      console.error("The HMRC sign-in could not start:", error);
      sessionStorage.removeItem(pendingKey);
      hideLoading();
      hideStatus();
      showStatus(
        siteText(
          "itsa-final.sign-in-not-started",
          "Submit could not start the HMRC sign-in, so nothing was sent to HMRC. Press the button again, or open this page in a new tab.",
        ),
        "error",
      );
    }
    return;
  }
  await run(hmrcGrantId);
}

async function retrieveFromForm(event) {
  event.preventDefault();
  const nino = document.getElementById("nino").value.replace(/\s+/g, "").toUpperCase();
  const taxYear = document.getElementById("taxYear").value.trim();
  const calculationId = document.getElementById("calculationId").value.trim();
  const calculationTestScenario = document.getElementById("calculationTestScenario")?.value;
  const runFraudPreventionHeaderValidation = document.getElementById("runFraudPreventionHeaderValidation")?.checked || false;

  if (!window.formErrors.requireFields(["nino", "taxYear", "calculationId"])) return;

  const calculationType = calculationId === linkedCalculation.calculationId ? linkedCalculation.calculationType : "";

  document.getElementById("recentSubmissionsChanged").style.display = "none";
  await ensureAuthorizedThen(
    "pendingFinalDeclarationRetrieveRequest",
    { nino, taxYear, calculationId, calculationType, calculationTestScenario, runFraudPreventionHeaderValidation },
    "read:self-assessment",
    async (hmrcGrantId) => {
      try {
        showLoading();
        hideStatus();
        showStatus(siteText("itsa-final.retrieving", "Retrieving calculation..."), "info");
        const calculation = await runRetrieveCalculation(
          nino,
          taxYear,
          calculationId,
          calculationTestScenario,
          runFraudPreventionHeaderValidation,
          hmrcGrantId,
        );
        retrievedCalculation = calculation;
        retrievedNino = nino;
        retrievedTaxYear = taxYear;
        retrievedCalculationId = calculationId;
        requestedCalculationType = calculationType;
        displayCalculation(calculation);
        document.getElementById("retrieveForm").style.display = "none";
        document.getElementById("declarationContainer").style.display = "block";
        hideStatus();
        // The person can declare while the loss positions load, so the spinner is the declaration's from here on.
        hideLoading();
        await displayBusinessesAndLossPositions(calculation, nino, taxYear, hmrcGrantId);
      } catch (error) {
        hideLoading();
        if (window.EntitlementStatus?.isBundleRefusal(error)) window.EntitlementStatus.showPassNeeded("hmrc");
        else
          showStatus(
            siteText("itsa-final.retrieve-failed", "Failed to retrieve the calculation: {reason}", { reason: error.message }),
            "error",
          );
      }
    },
  );
}

// One calculation at a time: a later answer cannot put another calculation under a declaration that is ticked.
const handleRetrieveFormSubmission = window.guardOnce(retrieveFromForm, "retrieveBtn");

function showDeclarationFailure(error) {
  // A figure changed since the calculation the customer confirmed - the fix is a
  // fresh calculation, not a retry of this same submission.
  if (window.EntitlementStatus?.isBundleRefusal(error)) {
    window.EntitlementStatus.showPassNeeded("hmrc");
  } else if (
    String(error.message || "").includes("RULE_RECENT_SUBMISSIONS_EXIST") ||
    String(error.message || "").includes("More recent submissions exist")
  ) {
    document.getElementById("recentSubmissionsChanged").style.display = "block";
    hideStatus();
  } else if (error.status === 403 && error.reason === "tokens_exhausted") {
    hideStatus();
    window.SubmissionCost?.refresh();
  } else {
    showStatus(
      window.hmrcOutcomeText(
        error,
        siteText("itsa-final.submit-failed", "Failed to submit the final declaration: {reason}", { reason: error.message }),
      ),
      "error",
    );
  }
}

async function fileFinalDeclaration() {
  const testScenario = document.getElementById("testScenario")?.value;
  const runFraudPreventionHeaderValidation = document.getElementById("runFraudPreventionHeaderValidation")?.checked || false;
  const totalIncomeTaxAndNicsDue = retrievedCalculation?.calculation?.taxCalculation?.totalIncomeTaxAndNicsDue;

  const declarationDetails = {
    nino: retrievedNino,
    taxYear: retrievedTaxYear,
    calculationId: retrievedCalculationId,
    calculationType: "final-declaration",
    totalIncomeTaxAndNicsDue,
  };

  await ensureAuthorizedThen(
    "pendingFinalDeclarationSubmitRequest",
    { declarationDetails, testScenario, runFraudPreventionHeaderValidation },
    "write:self-assessment",
    async (hmrcGrantId) => {
      try {
        showLoading();
        hideStatus();
        const result = await runSubmitDeclaration(
          declarationDetails,
          testScenario,
          runFraudPreventionHeaderValidation,
          hmrcGrantId,
          siteText("itsa-final.failure-answers-page", "The calculation and your declaration are still on this page."),
        );
        await showDeclarationCopy(declarationDetails, result);
        document.getElementById("declarationContainer").style.display = "none";
        document.getElementById("finalDeclarationResults").style.display = "block";
        hideStatus();
        window.dispatchEvent(new CustomEvent("bundle-changed"));
      } catch (error) {
        showDeclarationFailure(error);
      } finally {
        hideLoading();
      }
    },
  );
}

// One filing at a time: a second press while one is in flight does nothing, and the button is disabled until it settles.
const declareOnce = window.guardOnce(async () => {
  isDeclaring = true;
  try {
    await fileFinalDeclaration();
  } finally {
    isDeclaring = false;
  }
}, "submitDeclarationBtn");

async function handleSubmitDeclaration() {
  await declareOnce();
  updateSubmitEnabled();
}

function forgetSignIn() {
  sessionStorage.removeItem("currentActivity");
  sessionStorage.removeItem("oauth_state");
}

async function continueAfterOAuth() {
  const pendingRetrieve = JSON.parse(sessionStorage.getItem("pendingFinalDeclarationRetrieveRequest") || "null");
  const pendingSubmit = JSON.parse(sessionStorage.getItem("pendingFinalDeclarationSubmitRequest") || "null");
  try {
    const hmrcGrantId = window.hmrcScopeCheck.storedGrantId();

    if (!pendingRetrieve && !pendingSubmit) return;
    // A request that fails is made again in this form, and only a final calculation can be declared.
    linkedCalculation = pendingRetrieve ?? {
      calculationId: pendingSubmit.declarationDetails.calculationId,
      calculationType: "intent-to-finalise",
    };
    // The form would start a second request beside this one.
    document.getElementById("retrieveForm").style.display = "none";
    if ((await window.EntitlementStatus?.activityBundleHeld()) === false) {
      sessionStorage.removeItem("pendingFinalDeclarationRetrieveRequest");
      sessionStorage.removeItem("pendingFinalDeclarationSubmitRequest");
      document.getElementById("retrieveForm").style.display = "block";
      window.EntitlementStatus.showPassNeeded("hmrc");
      return;
    }

    if (pendingRetrieve) {
      showLoading();
      // Read once: a declaration can go from the page before the loss positions have loaded.
      sessionStorage.removeItem("pendingFinalDeclarationRetrieveRequest");
      showStatus(siteText("itsa-final.retrieving", "Retrieving calculation..."), "info");
      const calculation = await runRetrieveCalculation(
        pendingRetrieve.nino,
        pendingRetrieve.taxYear,
        pendingRetrieve.calculationId,
        pendingRetrieve.calculationTestScenario,
        pendingRetrieve.runFraudPreventionHeaderValidation,
        hmrcGrantId,
      );
      retrievedCalculation = calculation;
      retrievedNino = pendingRetrieve.nino;
      retrievedTaxYear = pendingRetrieve.taxYear;
      retrievedCalculationId = pendingRetrieve.calculationId;
      requestedCalculationType = pendingRetrieve.calculationType;
      displayCalculation(calculation);
      document.getElementById("declarationContainer").style.display = "block";
      hideStatus();
      hideLoading();
      forgetSignIn();
      await displayBusinessesAndLossPositions(calculation, pendingRetrieve.nino, pendingRetrieve.taxYear, hmrcGrantId);
    } else {
      showLoading();
      // Sent once: a reload from here on says that HMRC may have it, and does not send it again.
      sessionStorage.removeItem("pendingFinalDeclarationSubmitRequest");
      const result = await runSubmitDeclaration(
        pendingSubmit.declarationDetails,
        pendingSubmit.testScenario,
        pendingSubmit.runFraudPreventionHeaderValidation,
        hmrcGrantId,
        siteText("itsa-final.failure-answers-again", "Retrieve the calculation again and confirm the declaration again."),
      );
      await showDeclarationCopy(pendingSubmit.declarationDetails, result);
      document.getElementById("declarationContainer").style.display = "none";
      document.getElementById("finalDeclarationResults").style.display = "block";
      hideStatus();
      hideLoading();
      window.dispatchEvent(new CustomEvent("bundle-changed"));
      forgetSignIn();
    }
  } catch (error) {
    hideLoading();
    document.getElementById("retrieveForm").style.display = "block";
    const refusedForNoPass = window.EntitlementStatus?.isBundleRefusal(error);
    if (pendingSubmit) {
      showDeclarationFailure(error);
    } else if (refusedForNoPass) {
      window.EntitlementStatus.showPassNeeded("hmrc");
    } else {
      showStatus(window.hmrcOutcomeText(error, siteText("itsa.failed", "Failed: {reason}", { reason: error.message })), "error");
    }
    sessionStorage.removeItem("pendingFinalDeclarationRetrieveRequest");
    sessionStorage.removeItem("pendingFinalDeclarationSubmitRequest");
    if (!refusedForNoPass) {
      window.hmrcScopeCheck.clearHmrcToken();
      sessionStorage.removeItem("hmrcTokenScope");
    }
    forgetSignIn();
  }
}

function handleOAuthCallback() {
  if (!window.hmrcScopeCheck.takeAwayRequests("pendingFinalDeclarationRetrieveRequest", "pendingFinalDeclarationSubmitRequest"))
    continueAfterOAuth();
}

document.getElementById("itsaFinalDeclarationRetrieveForm").addEventListener("submit", handleRetrieveFormSubmission);
document.getElementById("submitDeclarationBtn").addEventListener("click", handleSubmitDeclaration);

window.displayCalculation = displayCalculation;
window.displayBusinessesAndLossPositions = displayBusinessesAndLossPositions;
window.showDeclarationCopy = showDeclarationCopy;

document.getElementById("newSearchBtn")?.addEventListener("click", () => {
  document.getElementById("finalDeclarationResults").style.display = "none";
  document.getElementById("retrieveForm").style.display = "block";
  document.getElementById("itsaFinalDeclarationRetrieveForm").reset();
  document.getElementById("declarationTick").checked = false;
  hideStatus();
});

document.getElementById("nino").addEventListener("input", function (e) {
  e.target.value = e.target.value.toUpperCase();
});

document.addEventListener("DOMContentLoaded", function () {
  initializePage();
  handleOAuthCallback();
});
