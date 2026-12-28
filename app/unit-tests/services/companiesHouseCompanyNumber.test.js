// SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
// Copyright (C) 2006-2026 DIY Accounting Limited

// app/unit-tests/services/companiesHouseCompanyNumber.test.js
// A company number as the XML Gateway takes it, and every envelope that carries one against the gateway's own schemas.

import { describe, test, expect } from "vitest";
import { validateXML } from "xmllint-wasm";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { gatewayCompanyNumber, refuseCompanyKindNotTaken } from "@app/services/companiesHouseCompanyNumber.js";
import {
  buildAccountsSubmission,
  buildCompanyDataRequest,
  buildFormSubmission,
  buildPaymentPeriodsRequest,
  buildStatusRequest,
} from "@app/services/companiesHouseXmlGateway.js";

const SCHEMA_DIR = join(process.cwd(), "fixtures", "companies-house-xmlgw");
const schemaFile = (name) => ({ fileName: name, contents: readFileSync(join(SCHEMA_DIR, name), "utf8") });
const schemaNames = (folder) => readdirSync(join(SCHEMA_DIR, folder)).filter((name) => name.endsWith(".xsd"));
const PRELOAD = [
  ...schemaNames("").map(schemaFile),
  ...schemaNames("vocabularies").map((name) => schemaFile(`vocabularies/${name}`)),
  // The status schema includes a version of the base types that is not published beside it.
  { ...schemaFile("baseTypes-v3-6.xsd"), fileName: "baseTypes-v3-4.xsd" },
];

// The schema's messages for the element of an envelope's Body. FormSubmission's schema declares no form, so Form is empty.
async function schemaErrors(envelopeXml, rootElement, schema) {
  const [element] = envelopeXml.match(new RegExp(`<${rootElement}[ >][\\s\\S]*</${rootElement}>`));
  const result = await validateXML({
    xml: [{ fileName: "body.xml", contents: element }],
    schema: [{ ...schemaFile(schema), fileName: `forms/${schema}` }],
    preload: [...PRELOAD, ...PRELOAD.map((file) => ({ ...file, fileName: `forms/${file.fileName}` }))].filter(
      ({ fileName }) => fileName !== `forms/${schema}`,
    ),
  });
  return result.valid ? [] : result.errors.map(({ message }) => message);
}

const COMMON = { presenterId: "12345678901", presenterCode: "SimTest1", companyAuthenticationCode: "AUTH01", transactionId: "1" };
const FILING = {
  ...COMMON,
  companyName: "GLENMORE ENGINEERING LIMITED",
  packageReference: "0012",
  submissionNumber: "00001A",
  dateSigned: "2026-06-30",
};

const ENVELOPES = [
  [
    "an accounts filing",
    "FormSubmission",
    "FormSubmission-v2-11.xsd",
    (companyNumber) => buildAccountsSubmission({ ...FILING, companyNumber, ixbrl: "<html/>" }),
  ],
  [
    "a form filing",
    "FormSubmission",
    "FormSubmission-v2-11.xsd",
    (companyNumber) => buildFormSubmission({ ...FILING, companyNumber, gatewayClass: "PSCCessation", formIdentifier: "PSCCessation" }),
  ],
  [
    "a company data request",
    "CompanyDataRequest",
    "CompanyData-v3-6.xsd",
    (companyNumber) => buildCompanyDataRequest({ ...COMMON, companyNumber, madeUpDate: "2026-06-30" }),
  ],
  [
    "a payment periods request",
    "PaymentPeriodsRequest",
    "PaymentPeriods-v1-0.xsd",
    (companyNumber) => buildPaymentPeriodsRequest({ ...COMMON, companyNumber }),
  ],
];

describe("a company number as the gateway takes it", () => {
  test.each([
    ["01234567", { digits: "01234567" }],
    ["SC000001", { digits: "000001", companyType: "SC" }],
    ["NI012345", { digits: "012345", companyType: "NI" }],
    ["R0000123", { digits: "0000123", companyType: "R" }],
    ["OC301234", { digits: "301234", companyType: "OC" }],
    ["SO300123", { digits: "300123", companyType: "SO" }],
    ["NC000123", { digits: "000123", companyType: "NC" }],
  ])("%s", (companyNumber, expected) => {
    expect(gatewayCompanyNumber(companyNumber)).toEqual(expected);
  });

  test.each(["SL012345", "LP012345", "FC012345", "IP12345R", "RS012345", "ABCDEFGH"])(
    "%s has no type in the schema and is refused",
    (companyNumber) => {
      expect(gatewayCompanyNumber(companyNumber)).toBeNull();
      const response = refuseCompanyKindNotTaken({ request: "/", headers: {}, companyNumber });
      expect(response.statusCode).toBe(400);
      expect(JSON.parse(response.body)).toMatchObject({
        reason: "company-kind-not-taken-from-software",
        companyNumber,
        message: `Companies House does not take this filing from software for the kind of company that ${companyNumber} is. Nothing was sent, and no token was used.`,
      });
      for (const [, , , build] of ENVELOPES) expect(() => build(companyNumber)).toThrow("no CompanyType");
    },
  );

  test("a company that the gateway takes is not refused", () => {
    expect(refuseCompanyKindNotTaken({ request: "/", headers: {}, companyNumber: "SC000001" })).toBeUndefined();
  });
});

describe("the envelopes of an English, a Scottish and a Northern Ireland company are valid against the gateway's schemas", () => {
  for (const [name, rootElement, schema, build] of ENVELOPES) {
    test.each([
      ["00000001", "<CompanyNumber>00000001</CompanyNumber>"],
      ["SC000001", "<CompanyNumber>000001</CompanyNumber><CompanyType>SC</CompanyType>"],
      ["NI000001", "<CompanyNumber>000001</CompanyNumber><CompanyType>NI</CompanyType>"],
    ])(`${name} of %s`, async (companyNumber, expected) => {
      const xml = build(companyNumber);
      expect(xml).toContain(expected);
      expect(xml.includes("<CompanyType>")).toBe(!/^\d/.test(companyNumber));
      expect(await schemaErrors(xml, rootElement, schema)).toEqual([]);
    });
  }

  test("a number with its letters in CompanyNumber is not valid", async () => {
    const xml = ENVELOPES[0][3]("SC000001").replace(/<CompanyNumber>.*<\/CompanyType>/, "<CompanyNumber>SC000001</CompanyNumber>");
    expect((await schemaErrors(xml, "FormSubmission", "FormSubmission-v2-11.xsd")).join()).toContain("CompanyNumber");
  });

  test("a status request names a company by its whole number", async () => {
    const xml = buildStatusRequest({ ...COMMON, companyNumber: "SC000001" });
    expect(xml).toContain("<CompanyNumber>SC000001</CompanyNumber>");
    expect(await schemaErrors(xml, "GetSubmissionStatus", "GetSubmissionStatus-v2-9.xsd")).toEqual([]);
  });
});
