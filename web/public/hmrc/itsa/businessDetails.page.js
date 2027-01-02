// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// page-chrome.js gives the text in the reader's language; without it (in a unit test) the English stands.
const siteText = (id, english, values) =>
  window.siteText
    ? window.siteText(id, english, values)
    : english.replace(/\{([A-Za-z]+)\}/g, (whole, name) => (values && name in values ? String(values[name]) : whole));

window.CarriedIdentifiers.bind("nino", document.getElementById("nino"));

// Global variables
let searchCriteriaHidden = false;

function hideSearchCriteria() {
  const container = document.getElementById("searchCriteriaContainer");
  const toggleBtn = document.getElementById("toggleSearchCriteriaBtn");
  const cancelBtn = document.getElementById("cancelRequestBtn");
  if (container && toggleBtn) {
    container.style.display = "none";
    toggleBtn.style.display = "inline-block";
    if (cancelBtn) cancelBtn.style.display = "inline-block";
    searchCriteriaHidden = true;
  }
}

function showSearchCriteria() {
  const container = document.getElementById("searchCriteriaContainer");
  const toggleBtn = document.getElementById("toggleSearchCriteriaBtn");
  const cancelBtn = document.getElementById("cancelRequestBtn");
  if (container && toggleBtn) {
    document.getElementById("businessDetailsForm").style.display = "";
    container.style.display = "block";
    toggleBtn.style.display = "none";
    if (cancelBtn) cancelBtn.style.display = "none";
    searchCriteriaHidden = false;
  }
}

function hideRequestControls() {
  document.getElementById("cancelRequestBtn").style.display = "none";
  document.getElementById("toggleSearchCriteriaBtn").style.display = "none";
  document.getElementById("businessDetailsForm").style.display = "none";
}

function cancelRequest() {
  sessionStorage.removeItem("pendingBusinessDetailsRequest");
  window.hmrcScopeCheck.clearHmrcToken();
  sessionStorage.removeItem("oauth_state");
  sessionStorage.removeItem("currentActivity");

  showSearchCriteria();
  document.getElementById("businessDetailsResults").style.display = "none";
  hideStatus();
  console.log("Request cancelled, session data cleared");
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
    if (devSection) {
      devSection.style.display = developerModeEnabled ? "block" : "none";
    }
  }

  updateDeveloperSectionVisibility();
  window.addEventListener("developer-mode-changed", updateDeveloperSectionVisibility);
}

function handleOAuthCallback() {
  if (!window.hmrcScopeCheck.takeAwayRequests("pendingBusinessDetailsRequest")) continueBusinessDetailsRetrieval();
}

async function continueBusinessDetailsRetrieval() {
  try {
    const hmrcGrantId = window.hmrcScopeCheck.storedGrantId();
    const pendingRequest = JSON.parse(sessionStorage.getItem("pendingBusinessDetailsRequest") || "null");

    if (!pendingRequest) {
      console.log("No pending business details request found");
      return;
    }

    console.log("Retrieved pending request:", pendingRequest);
    hideSearchCriteria();
    showLoading();
    hideStatus();
    showStatus(siteText("itsa-business-details.retrieving", "Retrieving business details..."), "info");

    if (pendingRequest.nino) document.getElementById("nino").value = pendingRequest.nino;
    if (pendingRequest.testScenario) document.getElementById("testScenario").value = pendingRequest.testScenario;
    if (pendingRequest.runFraudPreventionHeaderValidation)
      document.getElementById("runFraudPreventionHeaderValidation").checked = pendingRequest.runFraudPreventionHeaderValidation;

    const params = new URLSearchParams({ nino: pendingRequest.nino });
    if (pendingRequest.testScenario) params.append("Gov-Test-Scenario", pendingRequest.testScenario);
    if (pendingRequest.runFraudPreventionHeaderValidation) params.append("runFraudPreventionHeaderValidation", "true");

    const govClientHeaders = await getGovClientHeaders();

    const requestHeaders = {
      "x-mcp-hmrc-grant": hmrcGrantId,
      "Content-Type": "application/json",
      ...govClientHeaders,
    };

    const hmrcAccount = await window.readHmrcAccount();
    if (hmrcAccount) {
      requestHeaders["hmrcAccount"] = hmrcAccount;
    }

    const response = await window.authorizedFetch(`/api/v1/hmrc/itsa/business/details?${params}`, {
      method: "GET",
      headers: {
        ...requestHeaders,
        "x-wait-time-ms": "0",
      },
      pollPendingMessage: siteText("widget.still-processing", "Still processing..."),
      pollSuccessMessage: siteText("itsa-business-details.retrieved", "Business details retrieved."),
      pollErrorMessage: siteText("itsa-business-details.retrieve-failed", "Failed to retrieve business details."),
    });

    const result = await response.json();

    if (!response.ok) {
      if (response.status === 401) {
        window.hmrcScopeCheck.clearHmrcToken();
        showStatus(siteText("itsa.token-expired-reauth", "Access token expired. Please re-authenticate."), "error");
        showSearchCriteria();
        return;
      }
      throw new Error(
        hmrcErrorMessage(result, siteText("itsa-business-details.could-not-retrieve", "Failed to retrieve business details")),
      );
    }

    displayBusinesses(result.listOfBusinesses || []);
    document.getElementById("businessDetailsResults").style.display = "block";
    hideRequestControls();
    hideStatus();

    sessionStorage.removeItem("currentActivity");
    sessionStorage.removeItem("pendingBusinessDetailsRequest");
    sessionStorage.removeItem("oauth_state");
    console.log("Business details retrieval completed successfully");
  } catch (error) {
    console.error("Error retrieving business details:", error);
    showStatus(
      siteText("itsa-business-details.retrieve-failed-reason", "Failed to retrieve business details: {reason}", { reason: error.message }),
      "error",
    );
    showSearchCriteria();
    sessionStorage.removeItem("pendingBusinessDetailsRequest");
    window.hmrcScopeCheck.clearHmrcToken();
    sessionStorage.removeItem("oauth_state");
    sessionStorage.removeItem("currentActivity");
    console.log("Business details retrieval failed, cleared session storage to prevent retry loop");
  } finally {
    hideLoading();
  }
}

async function handleFormSubmission(event) {
  event.preventDefault();

  const formData = new FormData(event.target);
  const nino = formData.get("nino").replace(/\s+/g, "").toUpperCase();
  const testScenario = formData.get("testScenario");
  const runFraudPreventionHeaderValidation = document.getElementById("runFraudPreventionHeaderValidation")?.checked || false;

  if (!window.formErrors.requireFields(["nino"])) return;

  const hmrcGrantId = window.hmrcScopeCheck.storedGrantId();
  const scopeSufficient = hmrcGrantId && window.hmrcScopeCheck ? await window.hmrcScopeCheck.isTokenSufficient() : !!hmrcGrantId;

  if (!scopeSufficient) {
    if (hmrcGrantId) {
      console.log("HMRC access token exists but scope insufficient, clearing and re-authorizing");
      if (window.hmrcScopeCheck) window.hmrcScopeCheck.clearHmrcToken();
    }
    try {
      showLoading();
      showStatus(siteText("widget.hmrc-auth-starting", "Initiating HMRC authentication..."), "info");

      const state = generateRandomState();
      const requestData = { nino, testScenario, runFraudPreventionHeaderValidation };

      const hmrcAccount = await window.readHmrcAccount();
      const currentActivity = `${location.pathname}`;

      window.hmrcScopeCheck.holdForSignIn("pendingBusinessDetailsRequest", requestData, state);
      sessionStorage.setItem("currentActivity", currentActivity);
      console.log("Stored pending request and current activity:", requestData, currentActivity, hmrcAccount);

      const oauthScope = window.hmrcScopeCheck ? await window.hmrcScopeCheck.getOAuthScopeString() : "read:self-assessment";

      const authResponseUrl = await window.authUrlBuilder.buildHmrcAuthUrl(state, oauthScope, hmrcAccount || "live");
      console.log("Generated HMRC Auth URL:", authResponseUrl);

      showStatus(siteText("widget.hmrc-auth-redirecting", "Opening HMRC's sign-in page..."), "info");

      try {
        window.__correlation?.prepareRedirect?.();
      } catch {}
      window.location.href = authResponseUrl;
    } catch (error) {
      console.error("Authentication error:", error);
      showStatus(siteText("widget.hmrc-auth-failed", "Authentication failed: {reason}", { reason: error.message }), "error");
      hideLoading();
    }
  } else {
    try {
      showLoading();
      hideStatus();
      showStatus(siteText("itsa-business-details.retrieving", "Retrieving business details..."), "info");

      const params = new URLSearchParams({ nino });
      if (testScenario) params.append("Gov-Test-Scenario", testScenario);
      if (runFraudPreventionHeaderValidation) params.append("runFraudPreventionHeaderValidation", "true");

      const govClientHeaders = await getGovClientHeaders();

      const requestHeaders = {
        "x-mcp-hmrc-grant": hmrcGrantId,
        "Content-Type": "application/json",
        ...govClientHeaders,
      };

      const hmrcAccount = await window.readHmrcAccount();
      if (hmrcAccount) {
        requestHeaders["hmrcAccount"] = hmrcAccount;
      }

      const response = await window.authorizedFetch(`/api/v1/hmrc/itsa/business/details?${params}`, {
        method: "GET",
        headers: {
          ...requestHeaders,
          "x-wait-time-ms": "0",
        },
        pollPendingMessage: siteText("widget.still-processing", "Still processing..."),
        pollSuccessMessage: siteText("itsa-business-details.retrieved", "Business details retrieved."),
        pollErrorMessage: siteText("itsa-business-details.retrieve-failed", "Failed to retrieve business details."),
      });

      const result = await response.json();

      if (!response.ok) {
        if (response.status === 401) {
          window.hmrcScopeCheck.clearHmrcToken();
          showStatus(siteText("itsa.token-expired-retry", "Access token expired. Please try again."), "error");
          return;
        }
        throw new Error(
          hmrcErrorMessage(result, siteText("itsa-business-details.could-not-retrieve", "Failed to retrieve business details")),
        );
      }

      displayBusinesses(result.listOfBusinesses || []);
      document.getElementById("businessDetailsResults").style.display = "block";
      hideRequestControls();
      hideStatus();
    } catch (error) {
      console.error("Error retrieving business details:", error);
      showStatus(
        siteText("itsa-business-details.retrieve-failed-reason", "Failed to retrieve business details: {reason}", {
          reason: error.message,
        }),
        "error",
      );
    } finally {
      hideLoading();
    }
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// A radio button that fills the business ID in on the next pages. HMRC's type is its label on the screen; two
// businesses of one type differ by name and ID, so a screen reader hears the whole row.
function businessRadio(business, index, isPicked) {
  const radio = document.createElement("input");
  radio.type = "radio";
  radio.name = "pickedBusiness";
  radio.id = `business-${index}`;
  radio.value = business.businessId;
  radio.setAttribute("aria-labelledby", ["type", "name", "id"].map((part) => `business-${index}-${part}`).join(" "));
  radio.addEventListener("change", () => window.CarriedIdentifiers.remember("businessId", radio.value));
  radio.checked = isPicked;
  return radio;
}

function businessRow(business, index, headings, isPicked) {
  const type = el("label", "", business.typeOfBusiness || "");
  type.id = `business-${index}-type`;
  const typeCell = el("td");
  if (business.businessId) {
    type.htmlFor = `business-${index}`;
    const choice = el("div", "choice");
    choice.append(businessRadio(business, index, isPicked), type);
    typeCell.append(choice);
  } else {
    typeCell.append(type.textContent);
  }
  const nameCell = el("td", "", business.tradingName || "-");
  nameCell.id = `business-${index}-name`;
  const idCell = el("td", "", business.businessId || "");
  idCell.id = `business-${index}-id`;
  const row = document.createElement("tr");
  [typeCell, nameCell, idCell].forEach((cell, column) => {
    cell.dataset.label = headings[column];
    row.append(cell);
  });
  return row;
}

function displayBusinesses(businesses) {
  const tableContainer = document.getElementById("businessDetailsTable");

  if (!businesses || businesses.length === 0) {
    tableContainer.replaceChildren(
      el("p", "no-data", siteText("itsa.no-businesses-found", "No businesses found for the specified National Insurance number.")),
    );
    return;
  }

  const headings = [
    siteText("itsa.business-type", "Business type"),
    siteText("itsa.trading-name", "Trading name"),
    siteText("itsa.business-id", "Business ID"),
  ];
  const headerRow = document.createElement("tr");
  headings.forEach((heading) => headerRow.append(el("th", "", heading)));
  const thead = document.createElement("thead");
  thead.append(headerRow);

  const tbody = document.createElement("tbody");
  // The only business is picked at once. With more, the one that an earlier page carried is, when HMRC lists it.
  if (businesses.length === 1) window.CarriedIdentifiers.remember("businessId", businesses[0].businessId);
  const carriedId = window.CarriedIdentifiers.recall("businessId");
  tbody.append(
    ...businesses.map((business, index) => businessRow(business, index, headings, !!carriedId && business.businessId === carriedId)),
  );

  const table = el("table", "results-table business-picker");
  table.append(thead, tbody);
  const picker = document.createElement("fieldset");
  // The card is the frame: a second one leaves a narrow phone too little width for a business type.
  Object.assign(picker.style, { border: "0", margin: "0", padding: "0" });
  const legend = el("legend", "", siteText("itsa-business-details.pick-business", "Pick the business for the next pages"));
  legend.style.padding = "0";
  picker.append(legend, table);
  tableContainer.replaceChildren(picker);
}

document.getElementById("toggleSearchCriteriaBtn")?.addEventListener("click", () => {
  showSearchCriteria();
});

document.getElementById("cancelRequestBtn")?.addEventListener("click", () => {
  cancelRequest();
});

document.getElementById("newSearchBtn")?.addEventListener("click", () => {
  const form = document.getElementById("itsaBusinessDetailsForm");
  const resultsContainer = document.getElementById("businessDetailsResults");
  form.reset();
  resultsContainer.style.display = "none";
  showSearchCriteria();
  hideStatus();
});

document.getElementById("nino").addEventListener("input", function (e) {
  e.target.value = e.target.value.toUpperCase();
});

document.getElementById("itsaBusinessDetailsForm").addEventListener("submit", handleFormSubmission);

document.addEventListener("DOMContentLoaded", function () {
  console.log("JS block started loading: DOMContentLoaded event handler");
  initializePage();
  handleOAuthCallback();
  console.log("JS block finished loading: DOMContentLoaded event handler");
});

console.log("JS block finished loading.");

document.getElementById("addTestDataLink").addEventListener("click", (event) => {
  event.preventDefault();
  window.testDataGenerator.populateItsaBusinessDetailsForm();
});
