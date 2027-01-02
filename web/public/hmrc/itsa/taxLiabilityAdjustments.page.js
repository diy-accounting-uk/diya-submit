// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// page-chrome.js gives the text in the reader's language; without it (in a unit test) the English stands.
const siteText = (id, english, values) =>
  window.siteText
    ? window.siteText(id, english, values)
    : english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));

window.CarriedIdentifiers.buildTaxYearSelect(document.getElementById("taxYear"));
window.CarriedIdentifiers.bind("nino", document.getElementById("nino"));
window.CarriedIdentifiers.bind("taxYear", document.getElementById("taxYear"));

let loadedNino = "";
let loadedTaxYear = "";
// Whether HMRC holds a decrease for the year, which a claim with every decrease at 0 deletes.
let holdsDecreases = false;

// What a deletion answers when HMRC holds no adjustments for the year.
const NOTHING_HELD = Symbol("nothing held");

const JOURNEY_LINKS = [
  { href: "dashboard.html", text: siteText("itsa.link-back", "Back to Income Tax") },
  { href: "obligations.html", text: siteText("itsa.link-obligations", "See your obligations") },
];

const filedWords = () => siteText("itsa.result-filed-carry-back", "Carry-back of losses to an earlier year");

// The result states what HMRC accepted (the tax year, HMRC's reference and the stored receipt) above the copy
// of the adjustment sent.
async function showSavedRecord(adjustmentsDetails, saved) {
  const { renderItsaFilingResult } = await import("../../lib/itsa-filing-result.js");
  renderItsaFilingResult(document.getElementById("adjustmentsResults"), {
    heading: savesNothing(adjustmentsDetails)
      ? siteText("itsa.result-tax-liability-deleted", "Tax liability adjustment deleted")
      : siteText("itsa.result-tax-liability-saved", "Tax liability adjustment saved"),
    filed: filedWords(),
    filing: adjustmentsDetails,
    result: saved,
  });
  const { adjustmentsCopyHtml, mountCopy } = await import("../../lib/itsa-submission-record.js");
  mountCopy(
    document.getElementById("adjustmentsCopy"),
    adjustmentsCopyHtml({
      nino: adjustmentsDetails.nino,
      taxYear: adjustmentsDetails.taxYear,
      savedAt: new Date().toISOString(),
      correlationId: saved?.correlationId,
      carryBackLossesDecrease: adjustmentsDetails.carryBackLossesDecrease,
      links: JOURNEY_LINKS,
    }),
  );
  document.getElementById("adjustmentsEditForm").style.display = "none";
  document.getElementById("adjustmentsResults").style.display = "block";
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

const DECREASE_IDS = ["incomeTax", "class4", "capitalGainsTax"];

// A decrease left at 0 does not apply, so it is not sent.
function readDecreases() {
  return DECREASE_IDS.map((id) => ({ id, amount: window.parseMoneyInput(document.getElementById(id).value) ?? 0 })).filter(
    ({ amount }) => amount !== 0,
  );
}

// HMRC refuses a save that holds no decrease, so a claim that saves nothing deletes what HMRC holds.
function savesNothing({ carryBackLossesDecrease }) {
  return Object.keys(carryBackLossesDecrease).length === 0;
}

function populateEditForm(taxLiabilityAdjustments) {
  const carryBackLossesDecrease = taxLiabilityAdjustments?.carryBackLossesDecrease || {};
  document.getElementById("incomeTax").value = carryBackLossesDecrease.incomeTax ?? 0;
  document.getElementById("class4").value = carryBackLossesDecrease.class4 ?? 0;
  document.getElementById("capitalGainsTax").value = carryBackLossesDecrease.capitalGainsTax ?? 0;
}

async function loadAdjustments(nino, taxYear, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId) {
  const govClientHeaders = await getGovClientHeaders();
  return await getTaxLiabilityAdjustments(nino, taxYear, hmrcGrantId, govClientHeaders, runFraudPreventionHeaderValidation, testScenario);
}

// HMRC answers 404 for a tax year that it holds no tax liability adjustments for.
function holdsNone(error) {
  return !window.EntitlementStatus?.isBundleRefusal(error) && (error.status === 404 || /not.?found/i.test(error.message));
}

/** Opens the form on what HMRC holds, or on an empty one, with a line that says so, when it holds none. */
function openEditForm({ nino, taxYear }, held) {
  showFigures({ nino, taxYear }, held);
  holdsDecreases = DECREASE_IDS.some((id) => (held?.carryBackLossesDecrease?.[id] ?? 0) !== 0);
  hideStatus();
  if (!held) showStatus(siteText("itsa-tla.none-held", "HMRC has no tax liability adjustments on file yet for this tax year."), "info");
}

// A claim for a loss of the first years of a trade, or of its last 12 months, reaches this many tax years back.
const YEARS_A_LOSS_CAN_REACH = 3;

/** The tax years that a loss of a tax year such as "2026-27" can be carried back to, the latest first. */
function earlierTaxYears(taxYear) {
  return Array.from({ length: YEARS_A_LOSS_CAN_REACH }, (_, index) => {
    const startYear = Number(taxYear.slice(0, 4)) - 1 - index;
    return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
  });
}

// The request for the earlier year's figure that the page waits for, or null. An answer to any other is of another year or person.
let awaitedFigure = null;
let figureFailurePanel = null;

function setFigureWaits(waits) {
  document.getElementById("showEarlierYearBtn").disabled = waits;
  document.getElementById("earlierYear").disabled = waits;
}

/** Puts the earlier year's figure back to not retrieved, with no failure of an earlier request for it, and waits for none. */
function clearEarlierYearFigure() {
  awaitedFigure = null;
  figureFailurePanel?.remove();
  figureFailurePanel = null;
  setFigureWaits(false);
  document.getElementById("earlierYearFigure").textContent = siteText("itsa-tla.not-yet-retrieved-3ed66f", "Not yet retrieved");
  document.getElementById("earlierYearKind").textContent = "";
}

function showFigures({ nino, taxYear }, figures) {
  loadedNino = nino;
  loadedTaxYear = taxYear;
  document.getElementById("earlierYear").replaceChildren(...earlierTaxYears(taxYear).map((year) => new Option(year, year)));
  clearEarlierYearFigure();
  populateEditForm(figures);
  document.getElementById("loadCriteriaForm").style.display = "none";
  document.getElementById("adjustmentsEditForm").style.display = "block";
}

// One load at a time: the answer to an earlier one would take the place of the figures of the next, for another person or year.
function setLoadWaits(waits) {
  document.getElementById("loadBtn").disabled = waits;
}

// The form as it was when the person went to HMRC's sign-in with it.
function putFormBack({ adjustmentsDetails, holdsDecreases: heldDecreases }) {
  holdsDecreases = heldDecreases;
  putTickBack(adjustmentsDetails);
  showFigures(adjustmentsDetails, adjustmentsDetails);
}

// HMRC answers 404 when it holds nothing to delete, such as after a deletion whose answer the person never saw.
async function deleteWhatIsHeld(...request) {
  try {
    return await deleteTaxLiabilityAdjustments(...request);
  } catch (error) {
    if (error.code === "MATCHING_RESOURCE_NOT_FOUND") return NOTHING_HELD;
    throw error;
  }
}

/** The record of what HMRC took, or the form with a line that says that HMRC held nothing to delete. */
async function showOutcome(adjustmentsDetails, saved) {
  if (saved === NOTHING_HELD) return openEditForm(adjustmentsDetails, null);
  await showSavedRecord(adjustmentsDetails, saved);
  hideStatus();
}

async function saveAdjustments(adjustmentsDetails, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId) {
  const isDeletion = savesNothing(adjustmentsDetails);
  const send = isDeletion ? deleteWhatIsHeld : putTaxLiabilityAdjustments;
  const words = isDeletion
    ? {
        sending: siteText("itsa-tla.narrate-deleting", "Asking HMRC to delete the tax liability adjustments..."),
        notSent: siteText("itsa-tla.failure-not-deleted", "HMRC still holds the tax liability adjustments."),
      }
    : {
        sending: siteText("itsa-tla.narrate-sending", "Sending the tax liability adjustments to HMRC..."),
        notSent: siteText("itsa-tla.failure-not-sent", "HMRC has not got the tax liability adjustments."),
      };
  return await window.fileWithHmrc({ isSentOnce: true, ...words, answers: answersInForm() }, async () =>
    send(adjustmentsDetails, hmrcGrantId, await getGovClientHeaders(), runFraudPreventionHeaderValidation, testScenario),
  );
}

function answersInForm() {
  return siteText("itsa-tla.failure-answers-form", "Your figures are still in the form.");
}

// The types of a calculation that the person declared, at first and after an amendment.
const DECLARED_TYPES = ["final-declaration", "confirm-amendment"];

// From 2023-24 HMRC gives each calculation an outcome, and these types are of a declared one. Up to 2022-23 it gives none, and the
// type final-declaration is also of a calculation that is only ready to declare: finalDeclaration tells the two apart, when it is there.
function isSurelyDeclared({ calculationOutcome, finalDeclaration }) {
  return calculationOutcome !== undefined || finalDeclaration === true;
}

/** The calculations of a tax year that the person declared, or may have declared, the latest first. */
async function declaredCalculations(nino, taxYear, hmrcGrantId, govClientHeaders) {
  const testScenario = document.getElementById("calculationsTestScenario").value || null;
  try {
    const { calculations } = await getCalculations(nino, taxYear, hmrcGrantId, govClientHeaders, false, testScenario);
    return calculations
      .filter(({ calculationType, finalDeclaration }) => DECLARED_TYPES.includes(calculationType) && finalDeclaration !== false)
      .sort((one, other) => Date.parse(other.calculationTimestamp) - Date.parse(one.calculationTimestamp));
  } catch (error) {
    if (holdsNone(error)) return [];
    throw error;
  }
}

// A calculation that fails HMRC's business validation has messages and no figures, and its outcome is PROCESSED all the same.
function totalDueOf(answer) {
  const total = answer?.calculation?.taxCalculation?.totalIncomeTaxAndNicsDue;
  return Number.isFinite(total) ? total : undefined;
}

// What the page says of each answer. A figure is called final, or an estimate, only when HMRC gives it.
const FIGURE_WORDS = {
  final: (year) => siteText("itsa-tla.figure-final", "This is the final figure for {year}, from your final declaration.", { year }),
  beforeAmendment: (year) =>
    siteText(
      "itsa-tla.figure-before-amendment",
      "This is the figure of an earlier declaration for {year}, and not the final one. HMRC has a later amendment with no figure yet. Show it again later.",
      { year },
    ),
  notSaidDeclared: (year) =>
    siteText(
      "itsa-tla.figure-not-said-declared",
      "HMRC does not say whether you declared this figure for {year}. Check it against your tax return for that year.",
      { year },
    ),
  declaredWithNone: (year) =>
    siteText(
      "itsa-tla.figure-none-declared",
      "HMRC lists your final declaration for {year} with no figure. Find the total in your Self Assessment account on GOV.UK.",
      { year },
    ),
  estimate: (year) =>
    siteText(
      "itsa-tla.figure-estimate",
      "This is an estimate for {year}. HMRC has no final declaration from you for that year, so the figure can change.",
      { year },
    ),
  estimateBesideDeclaration: (year) =>
    siteText(
      "itsa-tla.figure-estimate-beside-declaration",
      "This is an estimate for {year}. HMRC also lists a calculation for a final declaration, with no figure, so the figure can change.",
      { year },
    ),
  estimateWithNone: (year) =>
    siteText(
      "itsa-tla.figure-none-estimate",
      "HMRC gave no figure with its estimate for {year}. Check what you sent to HMRC for that year, then show it again.",
      { year },
    ),
};

/**
 * HMRC's figure for a tax year and what it is. HMRC makes no new calculation of a year that is declared, so the declared ones are
 * read first, and an estimate is asked for only when HMRC processed none of them.
 * @returns {Promise<{total: number|undefined, words: (year: string) => string}>} total is undefined when HMRC gives no figure
 */
async function figureOfYear(nino, taxYear, hmrcGrantId, govClientHeaders) {
  const testScenario = document.getElementById("calculationTestScenario").value || null;
  const listed = await declaredCalculations(nino, taxYear, hmrcGrantId, govClientHeaders);
  const readable = listed.filter(({ calculationOutcome }) => calculationOutcome === undefined || calculationOutcome === "PROCESSED");
  for (const entry of readable) {
    const total = totalDueOf(await getCalculation(nino, taxYear, entry.calculationId, hmrcGrantId, govClientHeaders, false, testScenario));
    if (total === undefined) continue;
    if (!isSurelyDeclared(entry)) return { total, words: FIGURE_WORDS.notSaidDeclared };
    return { total, words: entry === listed[0] ? FIGURE_WORDS.final : FIGURE_WORDS.beforeAmendment };
  }
  if (readable.some(isSurelyDeclared)) return { total: undefined, words: FIGURE_WORDS.declaredWithNone };

  const total = totalDueOf(
    await triggerCalculation({ nino, taxYear, calculationType: "in-year" }, hmrcGrantId, govClientHeaders, false, testScenario),
  );
  if (total === undefined) return { total, words: FIGURE_WORDS.estimateWithNone };
  return { total, words: listed.length > 0 ? FIGURE_WORDS.estimateBesideDeclaration : FIGURE_WORDS.estimate };
}

// Shows HMRC's own calculation for the earlier year that the person chose, which the decrease is worked out from, so they
// have HMRC's figure in front of them while they enter the decrease. Nothing here is subtracted or computed - the page shows
// the figure and the customer enters their own.
async function showEarlierYearFigure() {
  const taxYear = document.getElementById("earlierYear").value;
  const nino = loadedNino;
  const hmrcGrantId = window.hmrcScopeCheck.storedGrantId();
  const figureEl = document.getElementById("earlierYearFigure");

  clearEarlierYearFigure();
  const request = Symbol(taxYear);
  awaitedFigure = request;
  setFigureWaits(true);
  figureEl.textContent = siteText("itsa-tla.retrieving-figure", "Retrieving from HMRC...");
  try {
    const answer = await window.fileWithHmrc(
      {
        sending: siteText("itsa-tla.narrate-asking-figure", "Asking HMRC for that year's calculation..."),
        notSent: siteText("itsa-tla.failure-figure-not-given", "HMRC has not given that year's figure."),
        answers: answersInForm(),
        noReceipt: siteText("itsa.no-receipt-request", "This request files nothing, so you can make it again."),
      },
      async () => {
        try {
          return await figureOfYear(nino, taxYear, hmrcGrantId, await getGovClientHeaders());
        } catch (error) {
          // The failure panel of a request that nobody waits for would stand on another person's form.
          if (awaitedFigure === request) throw error;
          console.error(error);
          return null;
        }
      },
    );
    if (awaitedFigure !== request) return;
    figureEl.textContent =
      answer.total === undefined ? siteText("itsa-tla.figure-none", "No figure from HMRC") : HmrcFieldTable.formatMoney(answer.total);
    document.getElementById("earlierYearKind").textContent = answer.words(taxYear);
  } catch (error) {
    figureFailurePanel = document.getElementById("failureDetail");
    figureEl.textContent = siteText("itsa-tla.figure-failed", "Could not retrieve HMRC's calculation for that year.");
    if (window.EntitlementStatus?.isBundleRefusal(error)) window.EntitlementStatus.showPassNeeded("hmrc");
    console.error(error);
  } finally {
    if (awaitedFigure === request) setFigureWaits(false);
  }
}

async function continueAfterOAuth() {
  const pendingLoad = JSON.parse(sessionStorage.getItem("pendingAdjustmentsLoadRequest") || "null");
  const pendingSave = JSON.parse(sessionStorage.getItem("pendingAdjustmentsSaveRequest") || "null");
  if (!pendingLoad && !pendingSave) return;

  showLoading();
  setLoadWaits(true);
  try {
    const hmrcGrantId = window.hmrcScopeCheck.storedGrantId();
    if ((await window.EntitlementStatus?.activityBundleHeld()) === false) {
      sessionStorage.removeItem("pendingAdjustmentsLoadRequest");
      sessionStorage.removeItem("pendingAdjustmentsSaveRequest");
      putRequestBack({ pendingLoad, pendingSave });
      window.EntitlementStatus.showPassNeeded("hmrc");
      return;
    }

    if (pendingLoad) {
      showStatus(siteText("itsa-tla.loading", "Loading tax liability adjustments..."), "info");
      const held = await loadAdjustments(
        pendingLoad.nino,
        pendingLoad.taxYear,
        pendingLoad.testScenario,
        pendingLoad.runFraudPreventionHeaderValidation,
        hmrcGrantId,
      ).catch((error) => {
        if (holdsNone(error)) return null;
        hideStatus();
        throw error;
      });
      putTickBack(pendingLoad);
      openEditForm(pendingLoad, held);
      sessionStorage.removeItem("pendingAdjustmentsLoadRequest");
    } else {
      // Sent once: a reload from here on says that HMRC may have it, and does not send it again.
      sessionStorage.removeItem("pendingAdjustmentsSaveRequest");
      const saved = await saveAdjustments(
        pendingSave.adjustmentsDetails,
        pendingSave.testScenario,
        pendingSave.runFraudPreventionHeaderValidation,
        hmrcGrantId,
      );
      await showOutcome(pendingSave.adjustmentsDetails, saved);
    }
    sessionStorage.removeItem("currentActivity");
    sessionStorage.removeItem("oauth_state");
  } catch (error) {
    putRequestBack({ pendingLoad, pendingSave });
    const refusedForNoPass = window.EntitlementStatus?.isBundleRefusal(error);
    if (refusedForNoPass) window.EntitlementStatus.showPassNeeded("hmrc");
    else showStatus(window.hmrcOutcomeText(error, siteText("itsa.failed", "Failed: {reason}", { reason: error.message })), "error");
    sessionStorage.removeItem("pendingAdjustmentsLoadRequest");
    sessionStorage.removeItem("pendingAdjustmentsSaveRequest");
    if (!refusedForNoPass) window.hmrcScopeCheck.clearHmrcToken();
    sessionStorage.removeItem("oauth_state");
    sessionStorage.removeItem("currentActivity");
  } finally {
    setLoadWaits(false);
    hideLoading();
  }
}

// The tick is on the form that loads, and the save sends it, so it goes to HMRC's sign-in with either request.
function putTickBack({ suspendTemporalValidations }) {
  document.getElementById("suspendTemporalValidations").checked = Boolean(suspendTemporalValidations);
}

function handleOAuthCallback() {
  const taken = window.hmrcScopeCheck.takeAwayRequests("pendingAdjustmentsLoadRequest", "pendingAdjustmentsSaveRequest");
  if (!taken) continueAfterOAuth();
  else putRequestBack({ pendingLoad: taken.pendingAdjustmentsLoadRequest, pendingSave: taken.pendingAdjustmentsSaveRequest });
}

// The page as it was when the person went to HMRC's sign-in, for a request that did not go or that failed.
function putRequestBack({ pendingLoad, pendingSave }) {
  if (pendingLoad) putTickBack(pendingLoad);
  if (pendingSave) putFormBack(pendingSave);
}

// Answers what the run answers, "leaving" when the browser is on its way to HMRC's sign-in, or "not-filed" with no pass.
async function ensureAuthorizedThen(pendingKey, pendingValue, run) {
  if ((await window.EntitlementStatus?.activityBundleHeld()) === false) {
    window.EntitlementStatus.showPassNeeded("hmrc");
    return "not-filed";
  }
  const hmrcGrantId = window.hmrcScopeCheck.storedGrantId();
  const scopeSufficient = hmrcGrantId && window.hmrcScopeCheck ? await window.hmrcScopeCheck.isTokenSufficient() : !!hmrcGrantId;

  if (!scopeSufficient) {
    if (hmrcGrantId && window.hmrcScopeCheck) window.hmrcScopeCheck.clearHmrcToken();
    return leaveForSignIn(pendingKey, pendingValue);
  }
  return run(hmrcGrantId);
}

// Answers "leaving", or "not-filed" when the browser cannot keep the request or the sign-in cannot start.
async function leaveForSignIn(pendingKey, pendingValue) {
  showLoading();
  showStatus(siteText("widget.hmrc-auth-starting", "Initiating HMRC authentication..."), "info");
  try {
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
    return "leaving";
  } catch (error) {
    console.error("The HMRC sign-in did not start:", error);
    sessionStorage.removeItem(pendingKey);
    sessionStorage.removeItem("oauth_state");
    hideLoading();
    hideStatus();
    showStatus(
      siteText(
        "itsa-tla.sign-in-not-started",
        "Nothing was sent to HMRC. Submit could not start the HMRC sign-in. Press the button again. If it does not start, close the other tabs that have Submit open and try once more.",
      ),
      "error",
    );
    return "not-filed";
  }
}

async function handleLoadFormSubmission(event) {
  event.preventDefault();
  const nino = document.getElementById("nino").value.replace(/\s+/g, "").toUpperCase();
  const taxYear = document.getElementById("taxYear").value.trim();
  const testScenario = document.getElementById("testScenario")?.value;
  const runFraudPreventionHeaderValidation = document.getElementById("runFraudPreventionHeaderValidation")?.checked || false;
  const suspendTemporalValidations = document.getElementById("suspendTemporalValidations")?.checked || false;

  if (!window.formErrors.requireFields(["nino", "taxYear"])) return;

  await ensureAuthorizedThen(
    "pendingAdjustmentsLoadRequest",
    { nino, taxYear, testScenario, runFraudPreventionHeaderValidation, suspendTemporalValidations },
    async (hmrcGrantId) => {
      try {
        showLoading();
        setLoadWaits(true);
        hideStatus();
        showStatus(siteText("itsa-tla.loading", "Loading tax liability adjustments..."), "info");
        const held = await loadAdjustments(nino, taxYear, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId);
        openEditForm({ nino, taxYear }, held);
      } catch (error) {
        hideStatus();
        if (window.EntitlementStatus?.isBundleRefusal(error)) {
          window.EntitlementStatus.showPassNeeded("hmrc");
        } else if (holdsNone(error)) {
          openEditForm({ nino, taxYear }, null);
        } else {
          showStatus(
            siteText("itsa-tla.load-failed", "Failed to load tax liability adjustments: {reason}", { reason: error.message }),
            "error",
          );
        }
      } finally {
        setLoadWaits(false);
        hideLoading();
      }
    },
  );
}

// The person checks what the claim saves before anything goes to HMRC.
async function handleSaveClick() {
  if (window.formErrors.reportMoneyProblems()) return;
  const decreases = readDecreases();
  if (decreases.length === 0 && !holdsDecreases) {
    window.formErrors.showFormErrors([
      {
        input: document.getElementById("incomeTax"),
        message: siteText(
          "itsa-tla.nothing-to-send",
          "There is nothing to send: HMRC holds no decrease for this tax year, and every decrease here is 0. Enter what your claim saves.",
        ),
        passes: () => readDecreases().length > 0,
      },
    ]);
    return;
  }
  const adjustmentsDetails = {
    nino: loadedNino,
    taxYear: loadedTaxYear,
    carryBackLossesDecrease: Object.fromEntries(decreases.map(({ id, amount }) => [id, amount])),
    suspendTemporalValidations: document.getElementById("suspendTemporalValidations")?.checked || false,
  };
  const testScenario = document.getElementById("testScenario")?.value;
  const runFraudPreventionHeaderValidation = document.getElementById("runFraudPreventionHeaderValidation")?.checked || false;

  if ((await window.EntitlementStatus?.activityBundleHeld()) === false) {
    window.EntitlementStatus.showPassNeeded("hmrc");
    return;
  }

  const { labelOf, openCheckPage } = await import("../../lib/itsa-check-page.js");
  openCheckPage(
    {
      kind: "carryBack",
      nothingToAdjust: decreases.length === 0,
      form: document.getElementById("adjustmentsEditForm"),
      filed: filedWords(),
      filing: { nino: loadedNino, taxYear: loadedTaxYear },
      note:
        decreases.length === 0
          ? siteText(
              "itsa-tla.check-deletes",
              "HMRC holds a carry-back decrease for this tax year. When you file, HMRC deletes it, and the year has none.",
            )
          : undefined,
      sections: [{ figures: decreases.map(({ id, amount }) => ({ label: labelOf(id), amount, typed: "claim", fieldId: id })) }],
      onFile: () => sendAdjustments(adjustmentsDetails, testScenario, runFraudPreventionHeaderValidation),
    },
    "saveBtn",
  );
}

// Sends what the person checked, or goes to HMRC's sign-in with it.
function sendAdjustments(adjustmentsDetails, testScenario, runFraudPreventionHeaderValidation) {
  return ensureAuthorizedThen(
    "pendingAdjustmentsSaveRequest",
    { adjustmentsDetails, testScenario, runFraudPreventionHeaderValidation, holdsDecreases },
    async (hmrcGrantId) => {
      try {
        showLoading();
        hideStatus();
        const saved = await saveAdjustments(adjustmentsDetails, testScenario, runFraudPreventionHeaderValidation, hmrcGrantId);
        await showOutcome(adjustmentsDetails, saved);
        return "filed";
      } catch (error) {
        if (window.EntitlementStatus?.isBundleRefusal(error)) window.EntitlementStatus.showPassNeeded("hmrc");
        else
          showStatus(
            window.hmrcOutcomeText(
              error,
              siteText("itsa-tla.save-failed", "Failed to save tax liability adjustments: {reason}", { reason: error.message }),
            ),
            "error",
          );
        return "not-filed";
      } finally {
        hideLoading();
      }
    },
  );
}

import("../../lib/itsa-year-end-fields.js").then(({ showYearEndFields }) => showYearEndFields(document, "taxLiabilityAdjustments"));

document.getElementById("itsaAdjustmentsLoadForm").addEventListener("submit", handleLoadFormSubmission);
document.getElementById("saveBtn").addEventListener("click", window.guardOnce(handleSaveClick, "saveBtn"));
document.getElementById("showEarlierYearBtn").addEventListener("click", showEarlierYearFigure);
document.getElementById("earlierYear").addEventListener("change", clearEarlierYearFigure);

document.getElementById("newSearchBtn")?.addEventListener("click", () => {
  document.getElementById("adjustmentsResults").style.display = "none";
  document.getElementById("loadCriteriaForm").style.display = "block";
  document.getElementById("adjustmentsEditForm").style.display = "none";
  document.getElementById("itsaAdjustmentsLoadForm").reset();
  clearEarlierYearFigure();
  hideStatus();
});

document.getElementById("nino").addEventListener("input", function (e) {
  e.target.value = e.target.value.toUpperCase();
});

document.addEventListener("DOMContentLoaded", function () {
  initializePage();
  handleOAuthCallback();
});
