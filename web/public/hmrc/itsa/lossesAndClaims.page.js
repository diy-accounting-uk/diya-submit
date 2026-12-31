// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// page-chrome.js gives the text in the reader's language; without it (in a unit test) the English stands.
const siteText = (id, english, values) =>
  window.siteText
    ? window.siteText(id, english, values)
    : english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));

window.CarriedIdentifiers.buildTaxYearSelect(document.getElementById("taxYear"));
window.CarriedIdentifiers.bind("nino", document.getElementById("nino"));
window.CarriedIdentifiers.bind("businessId", document.getElementById("businessId"));
window.CarriedIdentifiers.bind("taxYear", document.getElementById("taxYear"));

// The kind of business as HMRC names it: the value of the form's choice in every language.
const SELF_EMPLOYMENT = "self-employment";

const yearEndFields = import("../../lib/itsa-year-end-fields.js");

let loadedNino = "";
let loadedBusinessId = "";
let loadedTaxYear = "";
let loadedTypeOfBusiness = SELF_EMPLOYMENT;

const JOURNEY_LINKS = [
  { href: "dashboard.html", text: siteText("itsa.link-back", "Back to Income Tax") },
  { href: "obligations.html", text: siteText("itsa.link-obligations", "See your obligations") },
];

// The result states what HMRC accepted (the tax year, the business, HMRC's reference and the stored receipt)
// above the copy of the losses and claims sent.
async function showSavedRecord(lossesDetails, saved) {
  const { renderItsaFilingResult } = await import("../../lib/itsa-filing-result.js");
  renderItsaFilingResult(document.getElementById("lossesResults"), {
    heading: siteText("itsa.result-losses-saved", "Losses and claims saved"),
    filed: siteText("itsa.result-filed-losses", "Losses and claims for the tax year"),
    filing: lossesDetails,
    result: saved,
  });
  const { lossesCopyHtml, mountCopy } = await import("../../lib/itsa-submission-record.js");
  mountCopy(
    document.getElementById("lossesCopy"),
    lossesCopyHtml({
      kind: lossesDetails.typeOfBusiness,
      nino: lossesDetails.nino,
      businessId: lossesDetails.businessId,
      taxYear: lossesDetails.taxYear,
      savedAt: new Date().toISOString(),
      correlationId: saved?.correlationId,
      sent: { losses: lossesDetails.losses, claims: lossesDetails.claims },
      links: JOURNEY_LINKS,
    }),
  );
  document.getElementById("lossesEditForm").style.display = "none";
  document.getElementById("lossesResults").style.display = "block";
}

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
}

function isTradeLoss() {
  return document.getElementById("typeOfBusiness").value === SELF_EMPLOYMENT;
}

// Carry-back is refused server-side for anything but a sole trade (the sandbox's
// CARRY_BACK_CLAIM scenario), so the page hides the section entirely for a property
// business rather than letting the customer fill it in and be turned away.
function showClaimsOfKind() {
  const isTrade = isTradeLoss();
  for (const text of document.querySelectorAll("[data-loss-of]")) text.hidden = (text.dataset.lossOf === "trade") !== isTrade;
  document.getElementById("carryBackSection").style.display = isTrade ? "block" : "none";
  if (!isTrade) {
    document.getElementById("previousYearGeneralIncome").value = 0;
    document.getElementById("earlyYearLosses").value = 0;
    document.getElementById("terminalLosses").value = 0;
  }
  yearEndFields.then(({ showYearEndFields }) => showYearEndFields(document, isTrade ? "lossesAndClaims" : "propertyLossesAndClaims"));
  showCarrySideways();
}

// A property loss is set against other income only as far as it comes from capital allowances or agricultural
// expenses (Income Tax Act 2007, section 120), so a property business is offered that claim once it says so. A claim that is out of
// sight holds nothing.
function showCarrySideways() {
  const isOffered = isTradeLoss() || document.getElementById("lossFromAllowances").checked;
  document.getElementById("carrySidewaysSection").hidden = !isOffered;
  if (!isOffered) document.getElementById("currentYearGeneralIncome").value = 0;
  updateClaimSummary();
}

function hasEntry(...values) {
  return values.some((v) => (window.parseMoneyInput(v) ?? 0) !== 0);
}

// States plainly which claim is about to be made, before the customer saves - the
// sentence the plan calls for, so a customer never sends a claim they did not mean to.
function updateClaimSummary() {
  const carryForward = hasEntry(document.getElementById("currentYearLosses").value, document.getElementById("previousYearsLosses").value);
  const carrySideways = hasEntry(document.getElementById("currentYearGeneralIncome").value);
  const carryBack = hasEntry(
    document.getElementById("previousYearGeneralIncome").value,
    document.getElementById("earlyYearLosses").value,
    document.getElementById("terminalLosses").value,
  );

  const preferenceOrderSection = document.getElementById("preferenceOrderSection");
  preferenceOrderSection.style.display = carrySideways && carryBack ? "block" : "none";
  if (!(carrySideways && carryBack)) document.getElementById("applyFirst").value = "";

  const claims = [];
  if (carryForward) claims.push(siteText("itsa-losses.claim-forward", "carry the loss forward"));
  if (carrySideways) claims.push(siteText("itsa-losses.claim-sideways", "set it sideways against this year's other income"));
  if (carryBack) claims.push(siteText("itsa-losses.claim-back", "carry it back to an earlier year"));

  const summary = document.getElementById("claimSummary");
  summary.textContent =
    claims.length > 0
      ? siteText("itsa-losses.claim-summary", "This save will {claims}.", { claims: claims.join(", ") })
      : siteText("itsa-losses.no-claim", "No claim is entered yet.");
}

function readLosses() {
  const broughtForwardLosses = window.parseMoneyInput(document.getElementById("broughtForwardLosses").value) ?? 0;
  return broughtForwardLosses !== 0 ? { broughtForwardLosses } : {};
}

function readClaims() {
  const claims = {};

  const currentYearLosses = window.parseMoneyInput(document.getElementById("currentYearLosses").value) ?? 0;
  const previousYearsLosses = window.parseMoneyInput(document.getElementById("previousYearsLosses").value) ?? 0;
  if (currentYearLosses !== 0 || previousYearsLosses !== 0) {
    claims.carryForward = {};
    if (currentYearLosses !== 0) claims.carryForward.currentYearLosses = currentYearLosses;
    if (previousYearsLosses !== 0) claims.carryForward.previousYearsLosses = previousYearsLosses;
  }

  const currentYearGeneralIncome = window.parseMoneyInput(document.getElementById("currentYearGeneralIncome").value) ?? 0;
  if (currentYearGeneralIncome !== 0) {
    claims.carrySideways = { currentYearGeneralIncome };
  }

  if (document.getElementById("typeOfBusiness").value === SELF_EMPLOYMENT) {
    const previousYearGeneralIncome = window.parseMoneyInput(document.getElementById("previousYearGeneralIncome").value) ?? 0;
    const earlyYearLosses = window.parseMoneyInput(document.getElementById("earlyYearLosses").value) ?? 0;
    const terminalLosses = window.parseMoneyInput(document.getElementById("terminalLosses").value) ?? 0;
    if (previousYearGeneralIncome !== 0 || earlyYearLosses !== 0 || terminalLosses !== 0) {
      claims.carryBack = {};
      if (previousYearGeneralIncome !== 0) claims.carryBack.previousYearGeneralIncome = previousYearGeneralIncome;
      if (earlyYearLosses !== 0) claims.carryBack.earlyYearLosses = earlyYearLosses;
      if (terminalLosses !== 0) claims.carryBack.terminalLosses = terminalLosses;
    }
  }

  const applyFirst = document.getElementById("applyFirst").value;
  if (applyFirst && claims.carrySideways && claims.carryBack) {
    claims.preferenceOrder = { applyFirst };
  }

  return claims;
}

function populateEditForm(lossesAndClaims) {
  const losses = lossesAndClaims?.losses || {};
  const claims = lossesAndClaims?.claims || {};

  document.getElementById("broughtForwardLosses").value = losses.broughtForwardLosses ?? 0;
  document.getElementById("currentYearLosses").value = claims.carryForward?.currentYearLosses ?? 0;
  document.getElementById("previousYearsLosses").value = claims.carryForward?.previousYearsLosses ?? 0;
  document.getElementById("currentYearGeneralIncome").value = claims.carrySideways?.currentYearGeneralIncome ?? 0;
  document.getElementById("previousYearGeneralIncome").value = claims.carryBack?.previousYearGeneralIncome ?? 0;
  document.getElementById("earlyYearLosses").value = claims.carryBack?.earlyYearLosses ?? 0;
  document.getElementById("terminalLosses").value = claims.carryBack?.terminalLosses ?? 0;
  document.getElementById("applyFirst").value = claims.preferenceOrder?.applyFirst || "";
  document.getElementById("lossFromAllowances").checked = hasEntry(document.getElementById("currentYearGeneralIncome").value);

  showClaimsOfKind();
}

async function loadLossesAndClaims(nino, businessId, taxYear, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId) {
  const govClientHeaders = await getGovClientHeaders();
  return await getLossesAndClaims(
    nino,
    businessId,
    taxYear,
    hmrcGrantId,
    govClientHeaders,
    runFraudPreventionHeaderValidation,
    testScenario,
  );
}

// HMRC answers 404 for a business and a tax year that it holds no losses and no claims for.
function holdsNone(error) {
  return !window.EntitlementStatus?.isBundleRefusal(error) && (error.status === 404 || /not.?found/i.test(error.message));
}

/** Opens the form on what HMRC holds, or on an empty one, with a line that says so, when it holds none. */
function openEditForm({ nino, businessId, taxYear, typeOfBusiness }, held) {
  showFigures({ nino, businessId, taxYear, typeOfBusiness }, held);
  hideStatus();
  if (!held)
    showStatus(siteText("itsa-losses.none-held", "HMRC has no losses or claims on file yet for this business and tax year."), "info");
}

function showFigures({ nino, businessId, taxYear, typeOfBusiness }, figures) {
  loadedNino = nino;
  loadedBusinessId = businessId;
  loadedTaxYear = taxYear;
  loadedTypeOfBusiness = typeOfBusiness;
  document.getElementById("typeOfBusiness").value = typeOfBusiness;
  populateEditForm(figures);
  document.getElementById("loadCriteriaForm").style.display = "none";
  document.getElementById("lossesEditForm").style.display = "block";
}

// The form as it was when the person went to HMRC's sign-in with it.
function putFormBack({ lossesDetails }) {
  putTickBack(lossesDetails);
  showFigures(lossesDetails, lossesDetails);
}

async function saveLossesAndClaims(lossesDetails, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId) {
  return await window.fileWithHmrc(
    {
      isSentOnce: true,
      sending: siteText("itsa-losses.narrate-sending", "Sending the losses and claims to HMRC..."),
      notSent: siteText("itsa-losses.failure-not-sent", "HMRC has not got the losses and claims."),
      answers: siteText("itsa-losses.failure-answers-form", "Your figures are still in the form."),
    },
    async () =>
      putLossesAndClaims(lossesDetails, hmrcGrantId, await getGovClientHeaders(), runFraudPreventionHeaderValidation, testScenario),
  );
}

async function continueAfterOAuth() {
  const pendingLoad = JSON.parse(sessionStorage.getItem("pendingLossesLoadRequest") || "null");
  const pendingSave = JSON.parse(sessionStorage.getItem("pendingLossesSaveRequest") || "null");
  if (!pendingLoad && !pendingSave) return;

  if (pendingLoad) putLoadFormBack(pendingLoad);
  else putFormBack(pendingSave);
  const form = document.getElementById(pendingLoad ? "loadCriteriaForm" : "lossesEditForm");
  // The form would start a second request beside this one.
  form.style.display = "none";
  try {
    const hmrcGrantId = window.hmrcScopeCheck.storedGrantId();
    if ((await window.EntitlementStatus?.activityBundleHeld()) === false) {
      sessionStorage.removeItem("pendingLossesLoadRequest");
      sessionStorage.removeItem("pendingLossesSaveRequest");
      form.style.display = "block";
      window.EntitlementStatus.showPassNeeded("hmrc");
      return;
    }

    if (pendingLoad) {
      showLoading();
      // Asked for once: a reload from here on must not say that nothing was sent.
      sessionStorage.removeItem("pendingLossesLoadRequest");
      showStatus(siteText("itsa-losses.loading", "Loading losses and claims..."), "info");
      const held = await loadLossesAndClaims(
        pendingLoad.nino,
        pendingLoad.businessId,
        pendingLoad.taxYear,
        pendingLoad.testScenario,
        pendingLoad.runFraudPreventionHeaderValidation,
        hmrcGrantId,
      ).catch((error) => {
        if (holdsNone(error)) return null;
        hideStatus();
        throw error;
      });
      openEditForm(pendingLoad, held);
    } else {
      showLoading();
      // Sent once: a reload from here on says that HMRC may have it, and does not send it again.
      sessionStorage.removeItem("pendingLossesSaveRequest");
      const saved = await saveLossesAndClaims(
        pendingSave.lossesDetails,
        pendingSave.testScenario,
        pendingSave.runFraudPreventionHeaderValidation,
        hmrcGrantId,
      );
      await showSavedRecord(pendingSave.lossesDetails, saved);
      hideStatus();
    }
    sessionStorage.removeItem("currentActivity");
    sessionStorage.removeItem("oauth_state");
  } catch (error) {
    form.style.display = "block";
    const refusedForNoPass = window.EntitlementStatus?.isBundleRefusal(error);
    if (refusedForNoPass) window.EntitlementStatus.showPassNeeded("hmrc");
    else showStatus(window.hmrcOutcomeText(error, siteText("itsa.failed", "Failed: {reason}", { reason: error.message })), "error");
    sessionStorage.removeItem("pendingLossesLoadRequest");
    sessionStorage.removeItem("pendingLossesSaveRequest");
    if (!refusedForNoPass) {
      window.hmrcScopeCheck.clearHmrcToken();
      sessionStorage.removeItem("hmrcTokenScope");
    }
    sessionStorage.removeItem("oauth_state");
    sessionStorage.removeItem("currentActivity");
  } finally {
    hideLoading();
  }
}

// The tick is on the form that loads, and the save sends it, so it goes to HMRC's sign-in with either request.
function putTickBack({ suspendTemporalValidations }) {
  document.getElementById("suspendTemporalValidations").checked = Boolean(suspendTemporalValidations);
}

// The form that loads, with the kind of business and the tick that the person set.
function putLoadFormBack(request) {
  document.getElementById("typeOfBusiness").value = request.typeOfBusiness;
  putTickBack(request);
}

function handleOAuthCallback() {
  const taken = window.hmrcScopeCheck.takeAwayRequests("pendingLossesLoadRequest", "pendingLossesSaveRequest");
  if (!taken) continueAfterOAuth();
  if (taken?.pendingLossesLoadRequest) putLoadFormBack(taken.pendingLossesLoadRequest);
  if (taken?.pendingLossesSaveRequest) putFormBack(taken.pendingLossesSaveRequest);
}

async function ensureAuthorizedThen(pendingKey, pendingValue, run) {
  if ((await window.EntitlementStatus?.activityBundleHeld()) === false) {
    window.EntitlementStatus.showPassNeeded("hmrc");
    return;
  }
  const hmrcGrantId = window.hmrcScopeCheck.storedGrantId();
  const scopeSufficient = hmrcGrantId && window.hmrcScopeCheck ? await window.hmrcScopeCheck.isTokenSufficient() : !!hmrcGrantId;

  if (!scopeSufficient) {
    if (hmrcGrantId && window.hmrcScopeCheck) window.hmrcScopeCheck.clearHmrcToken();
    showLoading();
    showStatus(siteText("widget.hmrc-auth-starting", "Initiating HMRC authentication..."), "info");
    const state = generateRandomState();
    const hmrcAccount = await window.readHmrcAccount();
    window.hmrcScopeCheck.holdForSignIn(pendingKey, pendingValue, state);
    sessionStorage.setItem("currentActivity", `${location.pathname}`);
    const oauthScope = window.hmrcScopeCheck ? await window.hmrcScopeCheck.getOAuthScopeString() : "write:self-assessment";
    const authResponseUrl = await window.authUrlBuilder.buildHmrcAuthUrl(state, oauthScope, hmrcAccount || "live");
    try {
      window.__correlation?.prepareRedirect?.();
    } catch {}
    window.location.href = authResponseUrl;
    return;
  }
  await run(hmrcGrantId);
}

async function loadFromForm(event) {
  event.preventDefault();
  const nino = document.getElementById("nino").value.replace(/\s+/g, "").toUpperCase();
  const businessId = document.getElementById("businessId").value.trim();
  const typeOfBusiness = document.getElementById("typeOfBusiness").value;
  const taxYear = document.getElementById("taxYear").value.trim();
  const testScenario = document.getElementById("testScenario")?.value;
  const runFraudPreventionHeaderValidation = document.getElementById("runFraudPreventionHeaderValidation")?.checked || false;
  const suspendTemporalValidations = document.getElementById("suspendTemporalValidations")?.checked || false;

  if (!window.formErrors.requireFields(["nino", "businessId", "taxYear"])) return;

  await ensureAuthorizedThen(
    "pendingLossesLoadRequest",
    { nino, businessId, taxYear, typeOfBusiness, testScenario, runFraudPreventionHeaderValidation, suspendTemporalValidations },
    async (hmrcGrantId) => {
      try {
        showLoading();
        hideStatus();
        showStatus(siteText("itsa-losses.loading", "Loading losses and claims..."), "info");
        const held = await loadLossesAndClaims(nino, businessId, taxYear, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId);
        openEditForm({ nino, businessId, taxYear, typeOfBusiness }, held);
      } catch (error) {
        hideStatus();
        if (window.EntitlementStatus?.isBundleRefusal(error)) {
          window.EntitlementStatus.showPassNeeded("hmrc");
        } else if (holdsNone(error)) {
          openEditForm({ nino, businessId, taxYear, typeOfBusiness }, null);
        } else {
          showStatus(siteText("itsa-losses.load-failed", "Failed to load losses and claims: {reason}", { reason: error.message }), "error");
        }
      } finally {
        hideLoading();
      }
    },
  );
}

// One load at a time: a later answer cannot put another business under the figures of the form.
const handleLoadFormSubmission = window.guardOnce(loadFromForm, "loadBtn");

async function handleSaveClick() {
  if (window.formErrors.reportMoneyProblems()) return;
  const lossesDetails = {
    nino: loadedNino,
    businessId: loadedBusinessId,
    taxYear: loadedTaxYear,
    typeOfBusiness: loadedTypeOfBusiness,
    losses: readLosses(),
    claims: readClaims(),
    suspendTemporalValidations: document.getElementById("suspendTemporalValidations")?.checked || false,
  };
  const testScenario = document.getElementById("testScenario")?.value;
  const runFraudPreventionHeaderValidation = document.getElementById("runFraudPreventionHeaderValidation")?.checked || false;

  await ensureAuthorizedThen(
    "pendingLossesSaveRequest",
    { lossesDetails, testScenario, runFraudPreventionHeaderValidation },
    async (hmrcGrantId) => {
      try {
        showLoading();
        hideStatus();
        const saved = await saveLossesAndClaims(lossesDetails, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId);
        await showSavedRecord(lossesDetails, saved);
        hideStatus();
      } catch (error) {
        if (window.EntitlementStatus?.isBundleRefusal(error)) window.EntitlementStatus.showPassNeeded("hmrc");
        else
          showStatus(
            window.hmrcOutcomeText(
              error,
              siteText("itsa-losses.save-failed", "Failed to save losses and claims: {reason}", { reason: error.message }),
            ),
            "error",
          );
      } finally {
        hideLoading();
      }
    },
  );
}

showClaimsOfKind();

document.getElementById("itsaLossesLoadForm").addEventListener("submit", handleLoadFormSubmission);
document.getElementById("saveBtn").addEventListener("click", window.guardOnce(handleSaveClick, "saveBtn"));
document.getElementById("typeOfBusiness").addEventListener("change", showClaimsOfKind);
document.getElementById("lossFromAllowances").addEventListener("change", showCarrySideways);

["broughtForwardLosses", "currentYearLosses", "previousYearsLosses", "currentYearGeneralIncome"].forEach((id) => {
  document.getElementById(id).addEventListener("input", updateClaimSummary);
});
["previousYearGeneralIncome", "earlyYearLosses", "terminalLosses"].forEach((id) => {
  document.getElementById(id).addEventListener("input", updateClaimSummary);
});
document.getElementById("applyFirst").addEventListener("change", updateClaimSummary);

document.getElementById("newSearchBtn")?.addEventListener("click", () => {
  document.getElementById("lossesResults").style.display = "none";
  document.getElementById("loadCriteriaForm").style.display = "block";
  document.getElementById("lossesEditForm").style.display = "none";
  document.getElementById("itsaLossesLoadForm").reset();
  hideStatus();
});

document.getElementById("nino").addEventListener("input", function (e) {
  e.target.value = e.target.value.toUpperCase();
});

document.addEventListener("DOMContentLoaded", function () {
  initializePage();
  handleOAuthCallback();
});
