// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/functions/hmrc/hmrcItsaStateBenefitsPost.js
// Adds a state benefit, its type and dates, for a tax year with HMRC. HMRC takes a second one that is the
// same, which counts the income twice, so Submit reads what HMRC holds first and refuses it.

import { registerLambdaRoute } from "../../lib/httpServerToLambdaAdaptor.js";
import { addOnIngestHandler, addOnParameters, addOnWorkerHandler, callAddOnApi } from "../../services/itsaAddOnRequest.js";
import { API_VERSIONS, buildStateBenefitBody, paths, RELIEFS_ACTIVITY_ID } from "../../lib/hmrcItsaReliefsApi.js";
import { buildHmrcHeaders, hmrcHttpGet } from "../../services/hmrcApi.js";
import { RequestFailedError } from "../../services/asyncApiServices.js";
import { filingMayBeWithHmrc, openedFiling } from "../../services/hmrcFiling.js";

const TABLE_ENV = "HMRC_ITSA_STATE_BENEFITS_POST_ASYNC_REQUESTS_TABLE_NAME";

/* v8 ignore start */
export function apiEndpoint(app) {
  registerLambdaRoute(app, "post", "/api/v1/hmrc/itsa/state-benefits", ingestHandler);
}
/* v8 ignore stop */

export function extractAndValidateParameters(event, errorMessages) {
  const parameters = addOnParameters(event, errorMessages);
  const hmrcBody = buildStateBenefitBody({ ...parameters.body, taxYear: parameters.taxYear }, errorMessages);
  return { ...parameters, hmrcBody };
}

const BENEFIT_NAMES = {
  statePension: "State Pension",
  statePensionLumpSum: "State Pension lump sum",
  jobSeekersAllowance: "Jobseeker's Allowance",
  employmentSupportAllowance: "Employment and Support Allowance",
  incapacityBenefit: "Incapacity Benefit",
  bereavementAllowance: "Bereavement Allowance",
  otherStateBenefits: "Other state benefits",
};

// HMRC may give null for a list with no benefit in it, and for the end date of a benefit that has not ended.
function holdsSameBenefit(list, { benefitType, startDate, endDate }) {
  return [...(list?.stateBenefits ?? []), ...(list?.customerAddedStateBenefits ?? [])].some(
    (held) => held.benefitType === benefitType && held.startDate === startDate && (held.endDate ?? undefined) === endDate,
  );
}

const longDate = (isoDate) =>
  new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

// A refusal of the person's own request is the stored answer of the filing: an error thrown in the worker is logged
// as a fault, and the operator's alarm counts those.
function alreadyHeld({ hmrcBody: { benefitType, startDate, endDate }, taxYear, userSub }) {
  const dates = endDate ? `${longDate(startDate)} to ${longDate(endDate)}` : `from ${longDate(startDate)}`;
  const data = {
    code: "STATE_BENEFIT_ALREADY_HELD",
    message:
      `HMRC already holds ${BENEFIT_NAMES[benefitType]}, ${dates}, for ${taxYear}, so nothing was sent. ` +
      "To change its amounts, save them on the benefit that HMRC holds. " +
      "To change the dates of a benefit that you added, delete it, then add it again.",
  };
  return { result: { hmrcResponse: { ok: false, status: 422, headers: {}, data }, data: null }, userSub };
}

function notRead(cause) {
  const refusal = {
    statusCode: 503,
    code: "STATE_BENEFITS_NOT_READ",
    message: "HMRC did not say which state benefits it holds, so nothing was sent. Try again later.",
  };
  // The first set of fields is what the ingest handler answers from, the second what the worker stores for a poll.
  const error = new RequestFailedError(refusal);
  return Object.assign(error, { message: refusal.message, statusCode: 503, answerCode: refusal.code, retryable: true, cause });
}

async function readHeldBenefits(payload) {
  const { hmrcAccessToken, govClientHeaders, testScenario, hmrcAccount, userSub, requestId, traceparent, correlationId } = payload;
  const version = API_VERSIONS.stateBenefits;
  const headers = buildHmrcHeaders(hmrcAccessToken, govClientHeaders, testScenario, requestId, traceparent, correlationId, version);
  let held;
  try {
    held = await hmrcHttpGet(paths.stateBenefits(payload), headers, govClientHeaders, testScenario, hmrcAccount, {}, userSub);
  } catch (error) {
    throw notRead(error);
  }
  if (held.status === 429 || held.status >= 500) throw notRead(new Error(`HMRC answered ${held.status}`));
  return held;
}

export async function postItsaStateBenefits(payload) {
  // A later try of a filing that HMRC accepted, or may have, would find its own benefit held.
  const isFirstSend = !openedFiling()?.kept.acceptance && !filingMayBeWithHmrc();
  if (isFirstSend) {
    const held = await readHeldBenefits(payload);
    if (!held.ok && held.status !== 404) return { result: { hmrcResponse: held, data: null }, userSub: payload.userSub };
    if (held.ok && holdsSameBenefit(held.data, payload.hmrcBody)) return alreadyHeld(payload);
  }
  return callAddOnApi(payload, {
    method: "POST",
    path: paths.stateBenefits(payload),
    version: API_VERSIONS.stateBenefits,
    body: payload.hmrcBody,
    mayHold: (held) => holdsSameBenefit(held, payload.hmrcBody),
    receiptKind: "itsa-state-benefits",
    event: "itsa-state-benefits-filed",
  });
}

export const ingestHandler = addOnIngestHandler({
  tableEnv: TABLE_ENV,
  extractParameters: extractAndValidateParameters,
  send: postItsaStateBenefits,
  activityId: RELIEFS_ACTIVITY_ID,
});
export const workerHandler = addOnWorkerHandler({ tableEnv: TABLE_ENV, send: postItsaStateBenefits });
