<!-- SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0 -->
<!-- Copyright (C) 2006-2026 DIY Accounting Limited -->

<!-- @capability SITE-20 Document business governance and positioning
- **Use when:** a question needs the licensing terms, trademark rules, product strategy or marketing rules.
- **Does:** LICENSING.md sets out the PolyForm Internal Use License plus the additional grant for accountants and bookkeepers. TRADEMARKS.md covers trademark usage. ../diya-private/strategy/STRATEGY.md covers product strategy. ../diya-private/strategy/REPORT_COMPETITOR_ANALYSIS.md surveys the UK MTD market. ../diya-private/strategy/MARKETING_GUIDANCE.md covers HMRC and advertising-standards marketing copy rules.
- **Run:** no command; see Does and Entry
- **Entry:** `LICENSING.md`; `../diya-private/strategy/STRATEGY.md`
- **Files:** LICENSING.md, TRADEMARKS.md, ../diya-private/strategy/STRATEGY.md, ../diya-private/strategy/REPORT_COMPETITOR_ANALYSIS.md, ../diya-private/strategy/MARKETING_GUIDANCE.md
- **Keywords:** licensing, polyform, trademarks, strategy, competitor analysis, marketing guidance, hmrc marketing rules, advertising standards
@end-capability -->

# Licensing


Source: https://github.com/diy-accounting-uk/diya-submit

DIY Accounting Submit is free to use and the source is available. This page says which
licence covers which file.

## The layer

This repository is the hosted product: the PolyForm Internal Use License 1.0.0, plus the
additional grant in `LICENSE` that lets an accountant or bookkeeper use the service to
prepare accounts for their own clients. Use the hosted service, or run a local copy on your
own machine to keep your own books or your clients' books. Do not host this product, or a
renamed copy of it, for other people, and do not redistribute the source.

The DIYA-GL engine this repository calls (the `@diy-accounting-uk/diya-gl` package and its
image) is a separate, Apache-2.0 dependency and is not covered by this file.

The fraud prevention header modules of the deployed service are not in this repository.

### Running on localhost is permitted use

PolyForm Internal Use permits use for your own and your company's internal business
operations. Running a local copy of this site or its Docker image on your own machine is
exactly that. The licence stops at distribution: do not pass the software on to other
people, and do not host it for others under any name.

## Top-level directories

| Path | Licence |
| --- | --- |
| `_developers/` | PolyForm |
| `.claude/`, `.collab/`, `.githooks/`, `.github/`, `.mvn/`, `.run/` | PolyForm; the Maven wrapper is Apache-2.0 third-party code, see below |
| `app/` | PolyForm |
| `behaviour-tests/` | PolyForm |
| `cdk-application/`, `cdk-backup/`, `cdk-cost/`, `cdk-environment/`, `cdk-lake/`, `cdk-typescript/` | PolyForm |
| `data/` | PolyForm |
| `fixtures/` | PolyForm; the Companies House XML Gateway schemas under `fixtures/companies-house-xmlgw/` are Crown copyright, see below; `fixtures/hmrc-transaction-engine/` holds HMRC's IRmark example and TPVS replies byte for byte and carries no header; HMRC's taxonomy lists under `fixtures/hmrc-ct-comp/` are Crown copyright, see below; the names under `fixtures/frc-taxonomy/` come from the FRC's taxonomy, see below |
| `i18n/` | PolyForm |
| `infra/` | PolyForm |
| `mcp/` | PolyForm |
| `operator-keys/` | PolyForm |
| `plugins/` | PolyForm |
| `prompts/` | PolyForm |
| `reference/` | PolyForm for `UK-Government-Form-Field-Standards-Guide.md`; the HMRC and Stripe API descriptions are third-party, see below |
| `scripts/` | PolyForm |
| `videos/` | PolyForm |
| `web/` | PolyForm; the third-party items below cover specific files inside it |
| the root files | PolyForm |

### Files that carry no comment

An `.xlsx`, `.docx`, `.pdf`, `.png` or `.json` file cannot carry an SPDX header. Each takes
the licence its directory takes in the table above, unless "Third-party material" names it.

## Third-party material

- **qrcode** (`web/public/lib/qrcode.min.js`), MIT. The vendored copy carries node-qrcode's
  own MIT notice at the top of the file. A runtime dependency of the `qrcode` package named
  in `package.json`.
- **swagger-ui** 5.36.0 (`web/public/docs/api/vendor/`), Apache-2.0, SmartBear Software, built with
  **dompurify** 3.5.2 (MPL-2.0 OR Apache-2.0) and **react** and **react-dom** 18.3.1 (MIT). The
  swagger-ui licence text sits beside the vendored files; the API docs page serves them from the site.
  `NOTICE` names the other packages that the build includes.
- **Google "G" logo** (`web/public/images/g-logo.png`), used on `web/public/auth/login.html`
  under Google's brand guidelines for a sign-in button. Not licensed onward.
- **Microsoft logo** (`web/public/images/microsoft-logo.svg`), used under Microsoft's identity
  platform brand guidelines for a sign-in button. Not licensed onward.
- **PolicyBee logo** (`web/public/images/policybee-logo.png`), used under PolicyBee's affiliate
  terms. Not licensed onward.
- **Atkinson Hyperlegible and Arimo fonts** (`web/public/fonts/` and `web/marketing/brand/fonts/`), SIL
  Open Font License 1.1. The licence texts sit beside the files, in `OFL.txt` and `OFL-Arimo.txt`.
- **Lighthouse (Apache-2.0), Playwright (Apache-2.0, including the React-based UI its HTML
  reporter embeds, MIT) and OWASP ZAP reports** under `web/public/tests/`, generated
  third-party tool output kept for the public test history page.
- **Companies House XML Gateway schemas** (`fixtures/companies-house-xmlgw/`), Crown
  copyright, used under the
  [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).
- **HMRC form field standards** (`web/public/docs/hmrc-form-field-standards/`): the content patterns and
  the terminology that the demo quotes are Crown copyright, used under the Open Government Licence
  v3.0. The demo code is PolyForm.
- **HMRC material**, Crown copyright, used under the Open Government Licence v3.0: the CT600
  schema (`fixtures/hmrc-ct600/`), the Transaction Engine samples and replies
  (`fixtures/hmrc-transaction-engine/`), the API field descriptions in
  `web/public/lib/hmrc-field-table.js`, and the API descriptions in `reference/hmrc-*.yaml`.
- **HMRC Corporation Tax computations taxonomy** (`fixtures/hmrc-ct-comp/`): the concept names of
  the 2025 version and the English labels of some concepts from the 2024 version. Crown copyright,
  used under the Open Government Licence v3.0, which the
  [page that publishes the taxonomies](https://www.gov.uk/government/publications/taxonomies-accepted-by-hm-revenue-and-customs/taxonomies-accepted-by-hmrc)
  states.
- **FRC taxonomy names** (`fixtures/frc-taxonomy/`): the names that Submit writes in accounts come from the
  Financial Reporting Council's FRS 102 taxonomy at <https://xbrl.frc.org.uk/FRS-102/2026-01-01/>. Copyright ©
  The Financial Reporting Council and its licensors.
- **`.claude/skills/tax-sources/sources/`**: quotations from GOV.UK, Crown copyright, used under
  the Open Government Licence v3.0.
- **Stripe API description** (`reference/stripe-api-spec3.json`, `reference/stripe-api-spec3.yaml`, and an
  extract in `reference/stripe-api-payment-integration-subset.yaml`), MIT, Stripe, Inc. The licence text is
  `reference/LICENSE-STRIPE.txt`.
- **Companies House filing descriptions** (`web/public/lib/company/filing-history-descriptions.js`), from
  the api-enumerations repository of Companies House, which has no licence file.
- **Filed accounts from the Companies House register** (`app/unit-tests/fixtures/filed-accounts/`): the
  `register-*` files, with the names and addresses replaced. `SOURCES.md` beside them gives their origin.
- **Libraries in the DIYA-GL engine**: `web/public/lib/books-bundle.js` and the service image
  include, through `@diy-accounting-uk/diya-gl` (Apache-2.0): JSZip (MIT, taken under the MIT
  side of its MIT or GPL-3.0 offer), pako (MIT and Zlib), smol-toml (BSD-3-Clause, copyright
  Squirrel Chat et al.), Ajv and ajv-formats (MIT) and @xmldom/xmldom (MIT). `NOTICE` carries the
  attributions that the engine's own notice asks for.
- **DIYA-GL tax modules** (`web/public/lib/diya-gl/tax/`), Apache-2.0, copied verbatim from the
  @diy-accounting-uk/diya-gl package named in package.json by scripts/build-rates-page.mjs.
- **ffmpeg-static** (GPL-3.0-or-later) and the ffmpeg binary that it downloads: optional tools for the
  video scripts under `scripts/`, not part of the service, its image or its published packages.
- **Apache Maven Wrapper** (`mvnw`, `mvnw.cmd`, `.mvn/wrapper/maven-wrapper.properties`),
  Apache License 2.0, copyright the Apache Software Foundation.

## Runtime dependencies

Every package in `package.json`'s `dependencies` block, with the licence its own
`package.json` declares in `node_modules`:

| Package | Licence |
| --- | --- |
| `@aws-sdk/client-acm` | Apache-2.0 |
| `@aws-sdk/client-apigatewaymanagementapi` | Apache-2.0 |
| `@aws-sdk/client-athena` | Apache-2.0 |
| `@aws-sdk/client-budgets` | Apache-2.0 |
| `@aws-sdk/client-cloudformation` | Apache-2.0 |
| `@aws-sdk/client-cloudfront` | Apache-2.0 |
| `@aws-sdk/client-cloudwatch` | Apache-2.0 |
| `@aws-sdk/client-cloudwatch-logs` | Apache-2.0 |
| `@aws-sdk/client-cognito-identity-provider` | Apache-2.0 |
| `@aws-sdk/client-cost-explorer` | Apache-2.0 |
| `@aws-sdk/client-ecr` | Apache-2.0 |
| `@aws-sdk/client-eventbridge` | Apache-2.0 |
| `@aws-sdk/client-firehose` | Apache-2.0 |
| `@aws-sdk/client-glue` | Apache-2.0 |
| `@aws-sdk/client-guardduty` | Apache-2.0 |
| `@aws-sdk/client-lambda` | Apache-2.0 |
| `@aws-sdk/client-pinpoint-sms-voice-v2` | Apache-2.0 |
| `@aws-sdk/client-polly` | Apache-2.0 |
| `@aws-sdk/client-resource-groups-tagging-api` | Apache-2.0 |
| `@aws-sdk/client-route-53-domains` | Apache-2.0 |
| `@aws-sdk/client-s3` | Apache-2.0 |
| `@aws-sdk/client-secrets-manager` | Apache-2.0 |
| `@aws-sdk/client-securityhub` | Apache-2.0 |
| `@aws-sdk/client-sesv2` | Apache-2.0 |
| `@aws-sdk/client-sns` | Apache-2.0 |
| `@aws-sdk/client-sqs` | Apache-2.0 |
| `@aws-sdk/client-ssm` | Apache-2.0 |
| `@aws-sdk/client-sts` | Apache-2.0 |
| `@aws-sdk/client-xray` | Apache-2.0 |
| `@aws-sdk/s3-request-presigner` | Apache-2.0 |
| `@aws-sdk/util-dynamodb` | Apache-2.0 |
| `@diy-accounting-uk/diya-gl` | Apache-2.0 |
| `@google-analytics/data` | Apache-2.0 |
| `@google-cloud/bigquery` | Apache-2.0 |
| `@iarna/toml` | ISC |
| `@modelcontextprotocol/sdk` | MIT |
| `@smithy/node-http-handler` | Apache-2.0 |
| `aws-jwt-verify` | Apache-2.0 |
| `dotenv` | BSD-2-Clause |
| `google-auth-library` | Apache-2.0 |
| `happy-dom` | MIT |
| `pino` | MIT |
| `qrcode` | MIT |
| `stripe` | MIT |
| `uuid` | MIT |
| `zod` | MIT |

## Java libraries

The jars that build the CDK stacks include these `pom.xml` dependencies and the libraries that they
bring, which are Apache-2.0 except reactive-streams (MIT-0) and slf4j-api (MIT):

| Library | Licence |
| --- | --- |
| `javax.annotation:javax.annotation-api` | CDDL-1.1 or GPL-2.0 with the Classpath Exception |
| `org.apache.httpcomponents.core5:httpcore5` | Apache-2.0 |
| `org.slf4j:slf4j-simple` | MIT |
| `software.amazon.awscdk:aws-cdk-lib` | Apache-2.0 |
| `software.amazon.awssdk:lambda` | Apache-2.0 |
| `software.amazon.awssdk:s3` | Apache-2.0 |
| `software.constructs:constructs` | Apache-2.0 |

## SPDX identifiers

`LicenseRef-PolyForm-Internal-Use-1.0.0` for this repository's own work. PolyForm Internal
Use is not on the SPDX list, and the additional grant makes the text bespoke, so the
`LicenseRef` form points at `LICENSE` as the text it names. The root `package.json`
reads `SEE LICENSE IN LICENSE`; the other `package.json` files and the image labels carry the identifier.
