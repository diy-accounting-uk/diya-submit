// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

import { describe, test, expect } from "vitest";
import {
  getUkPropertyAnnualAmendErrorForScenario,
  getUkPropertyAnnualForScenario,
} from "@app/http-simulator/scenarios/itsa-uk-property-annual.js";

describe("the UK property annual submission's test scenarios", () => {
  test("a retrieve with no scenario finds nothing", () => {
    expect(getUkPropertyAnnualForScenario(undefined)).toMatchObject({ status: 404, body: { code: "MATCHING_RESOURCE_NOT_FOUND" } });
  });

  test("a retrieve refuses a scenario named NOT_FOUND, as HMRC's sandbox does", () => {
    expect(getUkPropertyAnnualForScenario("NOT_FOUND")).toMatchObject({
      status: 400,
      body: { code: "RULE_INCORRECT_GOV_TEST_SCENARIO" },
    });
  });

  test("a retrieve with UK_PROPERTY finds a submission", () => {
    expect(getUkPropertyAnnualForScenario("UK_PROPERTY").annualSubmission.ukProperty.adjustments.balancingCharge).toBe(100);
  });

  test("a create or amend takes the NOT_FOUND scenario", () => {
    expect(getUkPropertyAnnualAmendErrorForScenario("NOT_FOUND")).toMatchObject({
      status: 404,
      body: { code: "MATCHING_RESOURCE_NOT_FOUND" },
    });
  });
});
