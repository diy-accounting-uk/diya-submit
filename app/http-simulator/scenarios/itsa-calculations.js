// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/http-simulator/scenarios/itsa-calculations.js
// Gov-Test-Scenario handlers for the Individual Calculations v8.0 trigger, retrieve and final
// declaration endpoints

import { ADD_ONS_CALCULATION_SCENARIO } from "./itsa-calculation-add-ons.js";
import { calculationMetadata, selfEmploymentIncomeSource, startYearOf, taxYearPeriod } from "./itsa-calculation-shape.js";

// HMRC's list says how a calculation ended from 2023-24, and which days it covers from 2025-26.
const FIRST_YEAR_WITH_CALCULATION_OUTCOME = 2023;
const FIRST_YEAR_WITH_CALCULATION_PERIOD = 2025;

const triggerErrorScenarios = {
  NO_INCOME_SUBMISSIONS_EXIST: {
    status: 400,
    body: { code: "RULE_NO_INCOME_SUBMISSIONS_EXIST", message: "No income submissions exist for the tax year" },
  },
  FINAL_DECLARATION_RECEIVED: {
    status: 400,
    body: { code: "RULE_FINAL_DECLARATION_RECEIVED", message: "Final declaration has already been received" },
  },
  INCOME_SOURCES_CHANGED: {
    status: 400,
    body: { code: "RULE_INCOME_SOURCES_CHANGED", message: "Income sources data has changed. Trigger a new calculation" },
  },
  RECENT_SUBMISSIONS_EXIST: {
    status: 400,
    body: { code: "RULE_RECENT_SUBMISSIONS_EXIST", message: "More recent submissions exist. Trigger a new calculation" },
  },
  RESIDENCY_CHANGED: {
    status: 400,
    body: { code: "RULE_RESIDENCY_CHANGED", message: "Residency has changed. Trigger a new calculation" },
  },
  CALCULATION_IN_PROGRESS: {
    status: 400,
    body: {
      code: "RULE_CALCULATION_IN_PROGRESS",
      message: "A calculation is in progress. Please wait before triggering a new calculation",
    },
  },
  BUSINESS_VALIDATION_FAILURE: {
    status: 400,
    body: { code: "RULE_BUSINESS_VALIDATION_FAILURE", message: "Business validation rule failures" },
  },
  TAX_YEAR_NOT_ENDED: {
    status: 400,
    body: { code: "RULE_TAX_YEAR_NOT_ENDED", message: "The specified tax year has not yet ended" },
  },
};

/**
 * Get the trigger-a-calculation error response for a Gov-Test-Scenario header. STATEFUL falls
 * through to a successful trigger: this simulator has no per-user mutable state to track prior
 * submissions.
 * @param {string|undefined} scenario - Gov-Test-Scenario header value
 * @returns {null|{status: number, body: object}}
 */
export function getCalculationTriggerErrorForScenario(scenario) {
  if (!scenario) return null;
  const scenarioUpper = scenario.toUpperCase();
  if (scenarioUpper === "STATEFUL") return null;
  return triggerErrorScenarios[scenarioUpper] || null;
}

function emptyMessages() {
  return { info: [], warnings: [], errors: [] };
}

/** When a calculation of the requested tax year was made, when no trigger call gave the time. */
const exampleTimestamp = (taxYear) => `${startYearOf(taxYear)}-06-15T09:30:00.000Z`;

/** The inputs section: whose calculation it is and the business HMRC counted in it. */
function exampleInputs(nino, taxYear, taxRegime = "uk") {
  return {
    personalInformation: { identifier: nino, taxRegime },
    incomeSources: {
      businessIncomeSources: [
        selfEmploymentIncomeSource({
          businessId: "XAIS12345678910",
          taxYear,
          latestReceivedDateTime: exampleTimestamp(taxYear),
        }),
      ],
    },
  };
}

/**
 * Build the UK_SE_SAVINGS_EXAMPLE calculation: self-employment income with savings.
 * calculationType is whatever the trigger call asked for (in-year, intent-to-finalise or
 * intent-to-amend) - HMRC's real retrieve response carries the type the calculation was
 * triggered with, and a customer confirming a final declaration needs to see that reflected.
 */
function ukSeSavingsExample(nino, taxYear, calculationId, calculationType = "in-year") {
  return {
    metadata: calculationMetadata({ calculationId, taxYear, calculationType, calculationTimestamp: exampleTimestamp(taxYear) }),
    inputs: exampleInputs(nino, taxYear),
    calculation: {
      allowancesAndDeductions: { personalAllowance: 12570 },
      taxCalculation: {
        incomeTax: {
          totalIncomeReceivedFromAllSources: 19570,
          totalAllowancesAndDeductions: 12570,
          totalTaxableIncome: 7000,
          incomeTaxCharged: 1400,
          totalIncomeTaxDue: 1400,
        },
        nics: { totalNic: 500 },
        totalTaxDeducted: 0,
        totalIncomeTaxAndNicsDue: 1900,
      },
      endOfYearEstimate: { totalTaxableIncome: 15000 },
    },
    messages: emptyMessages(),
  };
}

/** Build the UK_SE_GIFTAID_EXAMPLE calculation: self-employment income with Gift Aid payments. */
function ukSeGiftaidExample(nino, taxYear, calculationId, calculationType = "in-year") {
  const example = ukSeSavingsExample(nino, taxYear, calculationId, calculationType);
  example.calculation.giftAid = { grossGiftAidPayments: 400, rate: 20, giftAidTax: 80 };
  example.calculation.taxCalculation = {
    incomeTax: {
      totalIncomeReceivedFromAllSources: 18570,
      totalAllowancesAndDeductions: 12570,
      totalTaxableIncome: 6000,
      incomeTaxCharged: 1200,
      totalIncomeTaxDue: 1200,
    },
    nics: { totalNic: 500 },
    totalTaxDeducted: 0,
    totalIncomeTaxAndNicsDue: 1700,
  };
  return example;
}

/** Build the SCOT_SE_DIVIDENDS_EXAMPLE calculation: Scottish self-employment with dividends. */
function scotSeDividendsExample(nino, taxYear, calculationId, calculationType = "in-year") {
  const example = ukSeSavingsExample(nino, taxYear, calculationId, calculationType);
  example.inputs = exampleInputs(nino, taxYear, "scotland");
  example.calculation.taxCalculation = {
    incomeTax: {
      totalIncomeReceivedFromAllSources: 21070,
      totalAllowancesAndDeductions: 13070,
      totalTaxableIncome: 8000,
      dividends: { incomeReceived: 500, allowancesAllocated: 500, taxableIncome: 0, incomeTaxAmount: 0 },
      incomeTaxCharged: 1600,
      totalIncomeTaxDue: 1600,
    },
    nics: { totalNic: 500 },
    totalTaxDeducted: 0,
    totalIncomeTaxAndNicsDue: 2100,
  };
  return example;
}

/** Build the ERROR_MESSAGES_EXIST body: errors exist and no calculation has been generated. */
function errorMessagesExist(nino, taxYear, calculationId, calculationType = "in-year") {
  return {
    metadata: calculationMetadata({ calculationId, taxYear, calculationType, calculationTimestamp: exampleTimestamp(taxYear) }),
    inputs: exampleInputs(nino, taxYear),
    messages: {
      info: [],
      warnings: [],
      errors: [{ id: "C15507", text: "Trading income allowance cannot be greater than turnover" }],
    },
  };
}

const retrieveScenarioBuilders = {
  UK_SE_SAVINGS_EXAMPLE: ukSeSavingsExample,
  UK_SE_GIFTAID_EXAMPLE: ukSeGiftaidExample,
  SCOT_SE_DIVIDENDS_EXAMPLE: scotSeDividendsExample,
  ERROR_MESSAGES_EXIST: errorMessagesExist,
  DYNAMIC: ukSeSavingsExample,
};

const NOT_FOUND_RESPONSE = {
  status: 404,
  body: { code: "MATCHING_RESOURCE_NOT_FOUND", message: "Matching resource not found" },
};

/**
 * Get the retrieve-a-calculation response for a Gov-Test-Scenario header. HMRC's own sandbox
 * answers with a success example when no scenario header is sent, matching every other ITSA
 * retrieve endpoint's simulator default. calculationType is the type the matching trigger call
 * was made with, if the caller has it - it lands in the response's metadata.calculationType the
 * way HMRC's own retrieve response does.
 * @param {string|undefined} scenario - Gov-Test-Scenario header value
 * @param {string} nino
 * @param {string} taxYear
 * @param {string} calculationId
 * @param {string} [calculationType] - in-year, intent-to-finalise or intent-to-amend
 * @returns {{calculation: object}|{status: number, body: object}}
 */
export function getCalculationForScenario(scenario, nino, taxYear, calculationId, calculationType = "in-year") {
  if (!scenario) return { calculation: ukSeSavingsExample(nino, taxYear, calculationId, calculationType) };

  const scenarioUpper = scenario.toUpperCase();
  if (scenarioUpper === "NOT_FOUND") return NOT_FOUND_RESPONSE;
  if (scenarioUpper === "STATEFUL" || scenarioUpper === ADD_ONS_CALCULATION_SCENARIO) {
    return { calculation: ukSeSavingsExample(nino, taxYear, calculationId, calculationType) };
  }

  const builder = retrieveScenarioBuilders[scenarioUpper];
  if (builder) return { calculation: builder(nino, taxYear, calculationId, calculationType) };

  return NOT_FOUND_RESPONSE;
}

/** The calculations HMRC's published example lists for a year: one that the person declared, and one made in the year. */
function exampleCalculations(taxYear) {
  const startYear = startYearOf(taxYear);
  const { from, to } = taxYearPeriod(taxYear);
  const declared = {
    calculationId: "c432a56d-e811-474c-a26a-76fc3bcaefe5",
    calculationTimestamp: `${startYear + 1}-07-12T07:51:43.112Z`,
    calculationType: "final-declaration",
  };
  const inYear = {
    calculationId: "f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c",
    calculationTimestamp: `${startYear + 1}-06-22T08:53:44.122Z`,
    calculationType: "in-year",
  };
  if (startYear < FIRST_YEAR_WITH_CALCULATION_OUTCOME) {
    const common = { requestedBy: "customer", taxYear, totalIncomeTaxAndNicsDue: 1900 };
    return [
      {
        ...declared,
        ...common,
        intentToSubmitFinalDeclaration: true,
        finalDeclaration: true,
        finalDeclarationTimestamp: `${startYear + 1}-07-13T07:51:43.112Z`,
      },
      { ...inYear, ...common, intentToSubmitFinalDeclaration: false, finalDeclaration: false },
    ];
  }
  const period = startYear >= FIRST_YEAR_WITH_CALCULATION_PERIOD ? { fromDate: from, toDate: to } : {};
  return [
    { ...declared, calculationTrigger: "attended", calculationOutcome: "PROCESSED", liabilityAmount: 1900, ...period },
    { ...inYear, calculationTrigger: "unattended", calculationOutcome: "REJECTED" },
  ];
}

const INCORRECT_TEST_SCENARIO = {
  status: 400,
  body: { code: "RULE_INCORRECT_GOV_TEST_SCENARIO", message: "The supplied Gov-Test-Scenario is not valid" },
};

/**
 * Get the list-calculations response for a Gov-Test-Scenario header. HMRC takes NOT_FOUND and DYNAMIC
 * here and refuses the names that its retrieve endpoint takes.
 * @param {string|undefined} scenario - Gov-Test-Scenario header value
 * @param {string} taxYear
 * @returns {{calculations: object[]}|{status: number, body: object}}
 */
export function getCalculationsForScenario(scenario, taxYear) {
  const scenarioUpper = String(scenario ?? "").toUpperCase();
  if (scenarioUpper === "NOT_FOUND") return NOT_FOUND_RESPONSE;
  if (scenarioUpper === "" || scenarioUpper === "DYNAMIC") return { calculations: exampleCalculations(taxYear) };
  return INCORRECT_TEST_SCENARIO;
}

const finalDeclarationErrorScenarios = {
  OUTSIDE_AMENDMENT_WINDOW: {
    status: 400,
    body: { code: "RULE_OUTSIDE_AMENDMENT_WINDOW", message: "You are outside the amendment window" },
  },
  FINAL_DECLARATION_IN_PROGRESS: {
    status: 400,
    body: { code: "RULE_FINAL_DECLARATION_IN_PROGRESS", message: "There is a calculation in progress for the tax year" },
  },
  FINAL_DECLARATION_RECEIVED: {
    status: 400,
    body: { code: "RULE_FINAL_DECLARATION_RECEIVED", message: "Final declaration has already been received" },
  },
  FINAL_DECLARATION_TAX_YEAR: {
    status: 400,
    body: {
      code: "RULE_FINAL_DECLARATION_TAX_YEAR",
      message: "The final declaration cannot be submitted until after the end of the tax year",
    },
  },
  INCOME_SOURCES_CHANGED: {
    status: 400,
    body: { code: "RULE_INCOME_SOURCES_CHANGED", message: "Income sources data has changed. Trigger a new calculation" },
  },
  INCOME_SOURCES_INVALID: {
    status: 400,
    body: { code: "RULE_INCOME_SOURCES_INVALID", message: "No valid income sources could be found" },
  },
  NO_INCOME_SUBMISSIONS_EXIST: {
    status: 400,
    body: { code: "RULE_NO_INCOME_SUBMISSIONS_EXIST", message: "No income submissions exist for the tax year" },
  },
  RECENT_SUBMISSIONS_EXIST: {
    status: 400,
    body: { code: "RULE_RECENT_SUBMISSIONS_EXIST", message: "More recent submissions exist. Trigger a new calculation" },
  },
  RESIDENCY_CHANGED: {
    status: 400,
    body: { code: "RULE_RESIDENCY_CHANGED", message: "Residency has changed. Trigger a new calculation" },
  },
  SUBMISSION_FAILED: {
    status: 400,
    body: { code: "RULE_SUBMISSION_FAILED", message: "The submission cannot be completed due to validation failures" },
  },
  NOT_FOUND: {
    status: 404,
    body: { code: "MATCHING_RESOURCE_NOT_FOUND", message: "Matching resource not found" },
  },
};

/**
 * Get the submit-final-declaration error response for a Gov-Test-Scenario header. STATEFUL
 * falls through to a successful declaration: this simulator has no per-user mutable state to
 * track a prior declaration.
 * @param {string|undefined} scenario - Gov-Test-Scenario header value
 * @returns {null|{status: number, body: object}}
 */
export function getFinalDeclarationErrorForScenario(scenario) {
  if (!scenario) return null;
  const scenarioUpper = scenario.toUpperCase();
  if (scenarioUpper === "STATEFUL") return null;
  return finalDeclarationErrorScenarios[scenarioUpper] || null;
}
