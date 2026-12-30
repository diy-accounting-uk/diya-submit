<!-- SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0 -->
<!-- Copyright (C) 2006-2026 DIY Accounting Limited -->

# Passes and tokens

A **pass** is a code of four words that adds one or more **bundles** to an account. A **bundle** opens **activities**, such as submitting a VAT return. Some activities cost **tokens**, and the bundle holds the tokens.

This document says how the code works. Each claim names its file and its function. A path is relative to the repository root.

## The words

| Word | Meaning | Where it is defined |
| --- | --- | --- |
| Activity | One thing a person can do, with its page and API paths, the bundles that open it and its `tokenCost` | `[[activities]]` in `web/public/submit.catalogue.toml` |
| Bundle | A named set of activities, with a duration (`timeout`) and tokens (`tokensGranted`) | `[[bundles]]` in `web/public/submit.catalogue.toml` |
| Pass type | A template with defaults for a pass | `[[passTypes]]` in `submit.passes.toml` |
| Pass | One stored record with a code | `buildPassRecord` in `app/services/passService.js` |
| Issuer | The account that paid tokens to make a pass, stored as a hashed sub in `issuedBy` | `ingestHandler` in `app/functions/account/passGeneratePost.js` |
| Referral pass | A pass with an `issuedBy` | `ingestHandler` in `app/functions/account/passPost.js` |
| Campaign pass | A pass with its own `grants`: one or more bundles, each with its own duration and tokens | `campaignTermsProblem` in `app/functions/account/passAdminPost.js` |
| Test pass | A pass with `testPass: true`; its bundle uses the HMRC sandbox | `ingestHandler` in `app/functions/account/passPost.js` |

## The life of a pass

1. An operator, a script, a workflow or a customer makes a pass. Each path ends in `createPass` in `app/services/passService.js`, except the test-lane script `scripts/redeem-test-pass.js`, which writes the same record itself with `putTestPass`.
2. The person opens `/pass.html?pass=<code>`. The page checks the code with `GET /api/v1/pass`, which needs no sign-in and uses nothing (`start` in `web/public/pass.page.js`, `checkPass` in `app/services/passService.js`).
3. The person signs in and presses the button. The page posts the code to `POST /api/v1/pass` (`redeem` in `web/public/pass.page.js`).
4. The Lambda checks the account, takes one use of the pass and grants each bundle (`ingestHandler` in `app/functions/account/passPost.js`, `grantBundle` in `app/functions/account/bundlePost.js`).
5. The bundle holds a count of tokens. A filing that HMRC or Companies House accepts takes tokens from it (`chargeTokenOnSuccess` in `app/services/tokenEnforcement.js`).

## The code

`generatePassphrase` in `app/lib/passphrase.js` picks four words at random and joins them with hyphens. `buildPassRecord` in `app/services/passService.js` stores the pass under the key `pass#` and the code. `putPass` in `app/data/dynamoDbPassRepository.js` refuses a key that exists, and `createPass` in `app/services/passService.js` then tries once more with a new code.

## Pass types

`submit.passes.toml` holds the defaults. A stored pass carries its own bundle, dates and limits, so redemption reads the record and never this file (`redeemPass` in `app/services/passService.js`).

| Pass type | Bundle | Validity | `maxUses` | Email needed | Other |
| --- | --- | --- | --- | --- | --- |
| `day-guest-test-pass` | `day-guest` | `P1D` | 1 | no | `test = true` |
| `day-guest-pass` | `day-guest` | `P1D` | 1 | no | |
| `resident-vat-test-pass` | `resident-vat` | `P1D` | 1 | no | `test = true` |
| `resident-vat-pass` | `resident-vat` | `P1D` | 1 | no | |
| `resident-pro-test-pass` | `resident-pro` | `P1D` | 1 | no | `test = true` |
| `resident-pro-pass` | `resident-pro` | `P1D` | 1 | no | |
| `resident-tax-agent-test-pass` | `resident-tax-agent` | `P1D` | 1 | no | `test = true` |
| `resident-tax-agent-pass` | `resident-tax-agent` | `P1D` | 1 | no | |
| `invited-guest` | `invited-guest` | `P1M` | 1 | yes | |
| `resident-guest` | `resident-guest` | none | 1 | yes | |
| `resident-pro-comp` | `resident-pro-comp` | `P1Y` | 1 | yes | |
| `operator` | `operator` | `P1Y` | 1 | yes | |
| `digital-pass` | `week-guest` | `P90D` | none | no | `userIssuable = true`, `reviewLimit = 1000` |
| `physical-pass` | `day-guest` | none | 1 | no | `userIssuable = true` |
| `campaign-pass` | `invited-guest` | `P3D` | 1 | no | |
| `custom-campaign` | `resident-vat-comp` | none | none | no | the operator sets the terms on each pass |

Two durations apply, and they are separate:

- **Validity** is how long the code can be redeemed. It sets `validUntil` on the pass (`buildPassRecord` in `app/services/passService.js`).
- **Bundle duration** is how long the bundle lasts from redemption. It comes from the pass's grant, else from the bundle's `timeout` (`grantBundle` in `app/functions/account/bundlePost.js`). A `resident-pro-pass` is valid for one day and gives a bundle with no end date.

### What each maker applies

The makers do not apply the same defaults.

| Maker | Validity | `maxUses` | `reviewLimit` | Email rule | `test` flag |
| --- | --- | --- | --- | --- | --- |
| `ingestHandler` in `app/functions/account/passGeneratePost.js` | from the pass type | from the pass type, else no cap | from the pass type | | |
| `ingestHandler` in `app/functions/account/passAdminPost.js` | only what the request says | the request, else 1; `null` means no cap | | only the operator bundle is checked | an operator's request, else the pass type; always set for a synthetic test user |
| `main` in `scripts/generate-pass.js` | `--validity-period`, else the pass type | `--max-uses`, else the pass type, else 1 | | stops when `requiresEmailRestriction` is true and there is no `--email` | from the pass type |

The admin API takes any `passTypeId`, and reads the pass type for its `test` flag alone. A `digital-pass` made by the script gets one use, no review limit and no issuer, because the script passes none of them to `createPass`.

Operators, scripts and workflows make a pass at no charge. A customer pays 10 tokens for a `digital-pass` or a `physical-pass`.

## Bundles

| Bundle | `enable` | `allocation` | Duration | Tokens | Refresh | Includes |
| --- | --- | --- | --- | --- | --- | --- |
| `default` | `never` | `automatic` | | | | |
| `day-guest` | `always` | `on-request` | `P1D` | 3 | | |
| `week-guest` | `on-pass` | `on-email-match` | `P7D` | 3 | | |
| `invited-guest` | `on-pass` | `on-email-match` | `P1M` | 3 | `P1M` | |
| `resident-guest` | `on-pass` | `on-email-match` | none | 3 | `P1M` | |
| `resident-vat` | `always` | `on-subscription` | none | 100 | `P1M` | |
| `resident-ltd` | `always` | `on-subscription` | none | 100 | `P1M` | |
| `resident-se` | `always` | `on-subscription` | none | 100 | `P1M` | |
| `resident-pro` | `always` | `on-subscription` | none | 100 | `P1M` | `resident-vat`, `resident-ltd` |
| `resident-tax-agent` | `always` | `on-subscription` | none | `unlimited` | | `resident-pro` |
| `resident-pro-comp` | `on-pass` | `on-email-match` | none | `unlimited` | | `resident-tax-agent` |
| `resident-vat-comp` | `on-pass` | `on-pass` | `P1Y` | 100 | `P1M` | `resident-vat` |
| `resident-ltd-comp` | `on-pass` | `on-pass` | `P1Y` | 100 | `P1M` | `resident-ltd` |
| `resident-se-comp` | `on-pass` | `on-pass` | `P1Y` | 100 | `P1M` | `resident-se` |
| `operator` | `on-pass` | `on-email-match` | none | none | | |

The values are in `web/public/submit.catalogue.toml`. An account holds at most one item of each bundle, because `putBundle` in `app/data/dynamoDbBundleRepository.js` keys it by the account and the bundle id.

A person buys an `on-subscription` bundle through Stripe Checkout, and `handleCheckoutComplete` in `app/functions/billing/billingWebhookPost.js` grants it. The prices are in the same file:

| Bundle | Year | Month | Listed on prod |
| --- | --- | --- | --- |
| `resident-vat` | £9.99 | £0.99 | yes |
| `resident-ltd` | £9.99 | £0.99 | yes |
| `resident-se` | £9.99 | £0.99 | no |
| `resident-pro` | £39.99 | £3.99 | yes |
| `resident-tax-agent` | £199.99 | £19.99 | no |

`listedInEnvironments` on a bundle names the environments that list it. A bundle without that field is listed in all of them.

How the code uses the other values:

- **Includes.** A bundle opens each activity of the bundles that it includes. `resolveAggregateBundles` in `web/public/lib/services/catalogue-aggregates.js` adds the holder to each activity's `bundles` list when `parseCatalog` in `app/services/productCatalog.js` loads the file.
- **What a pass may grant.** `passMayGrantBundle` in `app/services/passGrantRule.js` admits a bundle whose `enable` is `on-pass` or `always` and whose `allocation` is not `automatic`. A pass can therefore grant a subscription bundle with no payment.
- **`on-email-match` is a label.** No code compares an email because of it. The email check comes from `restrictedToEmailHash` on the pass (`validatePass` in `app/services/passService.js`), so a `week-guest` from a digital pass goes to any account.
- **The operator bundle.** `passGrantsOnlyToOperators` in `app/services/passGrantRule.js` names it. A pass for it must carry an operator's email, and only an operator can redeem it. An operator holds the bundle without a pass: `retrieveUserBundles` in `app/functions/account/bundleGet.js` adds it for an email that `isOperatorEmail` in `app/lib/operators.js` knows.
- **Direct requests.** `ingestHandler` in `app/functions/account/bundlePost.js` lets a person ask for an `on-request` bundle with no pass. `day-guest` is the only one. While that bundle has not ended, a second request answers 409 `already_granted`.
- **The cap.** `day-guest` has `cap = 100` across all accounts. `incrementCounter` in `app/data/dynamoDbCapacityRepository.js` holds it for a direct request. A pass skips it, because `ingestHandler` in `app/functions/account/passPost.js` sets `skipCapCheck`. The hourly `handler` in `app/functions/account/bundleCapacityReconcile.js` counts all unexpired allocations, so a bundle from a pass takes a place in the count after that.

## Make a pass

### The routes

`AccountNames.java` declares the routes (`infra/main/java/co/uk/diyaccounting/submit/names/AccountNames.java`), and `AccountStack.java` builds the Lambdas (`infra/main/java/co/uk/diyaccounting/submit/stacks/AccountStack.java`). `GET /api/v1/pass` is the only one with no JWT authorizer.

| Route | Handler file | Who may call it |
| --- | --- | --- |
| `GET /api/v1/pass` | `app/functions/account/passGet.js` | anyone |
| `POST /api/v1/pass` | `app/functions/account/passPost.js` | a signed-in person |
| `POST /api/v1/pass/generate` | `app/functions/account/passGeneratePost.js` | a signed-in person with a bundle that opens the activity and has 10 tokens, or no limit |
| `GET /api/v1/pass/my-passes` | `app/functions/account/passMyPassesGet.js` | a signed-in person, for their own passes |
| `POST /api/v1/pass/delete` | `app/functions/account/passDeletePost.js` | a signed-in person, for their own passes |
| `POST /api/v1/pass/admin` | `app/functions/account/passAdminPost.js` | an operator or a synthetic test user |
| `GET /api/v1/pass/campaign` | `app/functions/account/passCampaignGet.js` | an operator |
| `GET /api/v1/pass/held` | `app/functions/account/passHeldGet.js` | an operator |
| `POST /api/v1/pass/release` | `app/functions/account/passReleasePost.js` | an operator |

### A customer makes a pass

The pages are `web/public/passes/generate-digital.html` and `web/public/passes/generate-physical.html`. `ingestHandler` in `app/functions/account/passGeneratePost.js` does this:

1. It checks that the pass type has `userIssuable = true` and an entry in `GENERATE_ACTIVITY_BY_PASS_TYPE`.
2. It charges the activity `generate-pass-digital` or `generate-pass-physical`, 10 tokens each, with `consumeTokenForActivity` in `app/services/tokenEnforcement.js`. One bundle must open that activity and hold all 10 tokens, or be `unlimited`.
3. It makes the pass with `issuedBy` set to the caller's hashed sub. The charge comes first, so a failed write leaves the tokens spent.
4. It marks the account as a family affiliate when its email is on the family list (`putFamilyAffiliate` in `app/data/dynamoDbPassRepository.js`).
5. It asks for the email that carries the link and the QR code (`requestCustomerEmail` in `app/lib/customerEmailRequest.js`). A physical pass also gets a front and a back to print (`buildPassAttachments` in `app/lib/customerEmailTemplates.js`).

The switch `passGenerationSwitch` in `web/public/settings.page.js` stores the account setting `passGeneration`. It hides the two activities and the list of passes from the pages (`web/public/lib/services/catalog-service.js`, `fetchMyGeneratedPasses` in `web/public/lib/generated-passes.js`). The generate route does not read it.

### An operator makes a pass on the site

`web/public/operator/campaign-passes.html` makes a `custom-campaign` pass. `requestFromForm` in `web/public/operator/campaign-passes.page.js` sends `grants` to the admin route, with the first and last day, the total uses and the uses per account. The page lists the campaign passes through `GET /api/v1/pass/campaign`.

`campaignTermsProblem` in `app/functions/account/passAdminPost.js` sets these rules for a grant:

| Field | Rule |
| --- | --- |
| `bundleId` | in the catalogue, open to a pass, and not `on-subscription`; the answer names the comp bundle to use |
| `duration` | an ISO duration of years, months and days, at most 100 years |
| `tokens` | a positive whole number or `unlimited` |
| `tokenRefreshInterval` | an ISO duration, and only beside `tokens` |
| `usesPerAccount` (on the pass) | a positive whole number |

A request with `grants` or `usesPerAccount` is a campaign request. It must name its bundles in `grants`, and `bundleId` beside them is an error. The ban on `on-subscription` bundles applies to campaign requests alone: an operator can send `bundleId: "resident-vat"` with no `grants`.

Only an operator can make a campaign pass or restrict a pass to an email. A synthetic test user can make a pass for the bundles in `SYNTHETIC_ISSUABLE_BUNDLE_IDS` in `app/functions/account/passAdminPost.js`: `day-guest`, `invited-guest`, `resident-vat`, `resident-ltd`, `resident-pro` and `resident-tax-agent`. Every such pass is a test pass, and an email restriction in the request is dropped without an error. `isSyntheticTestUserEmail` in `app/lib/syntheticTestUser.js` tells who they are.

### An operator makes a pass with a workflow or a script

| Way | Command |
| --- | --- |
| Workflow | `gh workflow run generate-pass.yml -f pass-type=day-guest-pass -f environment=prod` |
| Workflow for ci, with the output of a prod run | `gh workflow run generate-pass.yml -f pass-type=day-guest-test-pass -f environment=ci -f private-output=true` |
| Script | `node scripts/generate-pass.js invited-guest ci --email user@example.com` |

- `.github/workflows/generate-pass.yml` runs `scripts/generate-pass.js`. `app/lib/qrCodeGenerator.js` draws the QR codes (PNG and annotated SVG). The workflow offers no `digital-pass`, `physical-pass`, `campaign-pass` or `custom-campaign`.
- For prod, the run shows the pass type and the count. The codes, the links, the QR codes and the sign-in details of the test users go to `generated-passes/<run id>/` in the environment's private exports bucket (`BackupExportsBucket` of `<environment>-env-BackupStack`) for 30 days. No input turns this off for prod. For ci, `private-output=true` turns it on.
- The run prints the command that copies them to the laptop:

  ```bash
  aws s3 cp --recursive s3://<bucket>/generated-passes/<run id>/ qr-codes/<run id>/ --profile diya-submit-<ci|prod>
  ```

- A ci run without `private-output` writes the codes, the links and the sign-in details of the test users to the step summary, and keeps the QR codes as an artifact for 30 days.
- The workflow's `request-id` input is required for `invited-guest`, `resident-guest`, `resident-pro-comp` and `operator`. `node scripts/data-subject.js request <ci|prod>` asks for the person's email and prints the id. The run reads the email, uses it once and deletes the request. The run, the QR codes and the pass details leave the email out.
- Anyone can read the `notes` of a ci run without `private-output`, so they name no person. The inputs `max-uses`, `validity-period`, `quantity` and `notes` are optional.
- The input `generate-hmrc-user` makes an HMRC sandbox test user and is on by default. The input `generate-cognito-user` makes a Cognito native test user and is off by default.
- The workflow also runs each day at 09:00 UTC, and as `generate-test-pass` in `.github/workflows/deploy.yml`. It runs on a push that changes `submit.passes.toml`, `app/services/passService.js`, `app/lib/emailHash.js` or the workflow file. Those runs make a `day-guest-test-pass`.
- The script writes to the table `<environment>-env-passes` with your AWS credentials (`main` in `scripts/generate-pass.js`). With `--qr` it also writes the QR codes to `qr-codes/` and the details to `passes-output.json`. With `--to s3://<bucket>/<folder>` it writes them to the bucket and prints no code. In GitHub Actions a pass for prod needs `--to`.

## Redeem a pass

### The pages

| Page or widget | What it does with `?pass=` |
| --- | --- |
| `web/public/pass.page.js` | shows what the pass gives; one press redeems it |
| `web/public/bundles.page.js` | forwards to `/pass.html`; the box "Have a pass?" in `web/public/bundles.html` opens the same page |
| `web/public/widgets/pass-redeemer.js` | on an activity page, forwards to `/pass.html` with that page's path as `next` |

A signed-in person must press the button, because any site can link to these pages. A person who pressed it while signed out goes to the sign-in first. The pass then redeems at once when they come back: `onRedeemClick` stores the code under `ADD_ON_RETURN_KEY` in `web/public/pass.page.js`, and `start` reads it.

### The checks, in order

`ingestHandler` in `app/functions/account/passPost.js` makes these checks. The order decides which answer a person gets, and whether the pass loses a use.

| Step | Check | Refusal | Status |
| --- | --- | --- | --- |
| 1 | The issuer redeems their own pass | `own_pass` | 403 |
| 2 | The account has redeemed this referral pass before | `already_redeemed` | 409 |
| 3 | The account has reached `usesPerAccount` (1 when absent) on any other pass | `account_limit_reached` | 409 |
| 4 | The account holds a granted bundle that carries a `stripeSubscriptionId`, ended or not | `already_held` | 409 |
| 5 | A pass may not grant the bundle, or the account is not an operator's | `not_grantable` | 403 |
| 6 | The account holds a granted bundle on better terms (`worseGrant`) | `already_held` | 409 |
| 7 | A referral pass, and the account has used a referral pass before (`claimReferral`) | `referral_already_used` | 409 |
| 8 | The pass itself (`redeemPass`), and this takes one use | the reasons below | 200, with `redeemed: false` |
| 9 | The count for this account, in one conditional write (`recordRedemption`) | `account_limit_reached` | 409 |
| 10 | The grant of each bundle (`grantBundle`) | | 200, with `redeemed: true` |

- A code that no record has skips steps 1 to 7, and step 8 answers `not_found`.
- Step 7 claims the referral only when the pass can be redeemed at that moment (`checkPass`). A referral pass that has ended or is used up therefore gives its own reason, also to an account that has used a referral pass.
- Steps 1 to 7 take no use. Step 9 refuses after step 8 has taken one, and nothing gives that use back. Two redemptions at once by one account reach it.
- An account can redeem **one referral pass, ever**. `putReferralClaim` in `app/data/dynamoDbPassRepository.js` stores one item for each account. Digital and physical passes both count.
- The referral claim is given back when the pass or the grant then fails (`releaseReferral` in `app/services/passService.js`).

`worseGrant` in `app/functions/account/passPost.js` compares the bundle the account holds with the bundle the pass would give:

| The held bundle | Answer |
| --- | --- |
| has ended | redeem |
| ends later than the grant would, or has no end when the grant has one | refuse |
| ends at the same time and has more tokens left | refuse |
| anything else | redeem: the new bundle replaces the old one, and its unspent tokens are lost |

One worse grant refuses the whole pass.

### Why the pass itself is refused

`redeemPass` in `app/data/dynamoDbPassRepository.js` counts a use with one conditional write, so two people cannot take the last use. `diagnoseFailure` in `app/services/passService.js` then finds the reason, in this order.

| Reason | Cause |
| --- | --- |
| `not_found` | no record has this code |
| `revoked` | `revokedAt` is set; no route or script sets it |
| `exhausted` | `useCount` has reached `maxUses` |
| `held_for_review` | `useCount` has reached `reviewLimit` |
| `not_yet_valid` | the time is before `validFrom` |
| `expired` | the time is after `validUntil`; a pass that its issuer deleted also gives this |

An email-restricted pass has two more reasons, and both come before the use is taken (`redeemPass` in `app/services/passService.js`): `wrong_email`, and `email_required` when the sign-in carries no email. `GET /api/v1/pass` cannot check the email. It answers `valid: true` with `emailRestricted: true` (`validatePass` in `app/services/passService.js`).

`hashEmailWithVersion` in `app/lib/emailHash.js` hashes the person's email with the secret version that the pass names in `emailHashSecretVersion`. A pass still works after a rotation of the secret.

### The grant

`grantBundle` in `app/functions/account/bundlePost.js` deletes the bundle of the same id that the account holds, then writes a new one with:

- `expiry` from the grant's `duration`, else the bundle's `timeout`
- `tokensGranted` from the grant's `tokens`, else the bundle's, and `tokensConsumed` at 0
- `tokensSetByPass`: true when the grant set `tokens`, false when they are the catalogue's
- `tokenResetAt` from the refresh interval, or `null`
- `qualifiers.synthetic` set to true for a test pass
- `acquisition`, with the pass code as `ref` for a referral pass; an account whose stored acquisition already names a source keeps that one

`qualifiers.synthetic` puts the browser in the HMRC sandbox (`web/public/index.page.js`), and makes the checkout use Stripe test mode, with the prices in the variables that start `STRIPE_TEST_PRICE_ID` (`app/functions/billing/billingCheckoutPost.js`). A synthetic test user's email also selects test mode. `qualifiers.stripeTestMode` selects the test key for the customer portal (`app/functions/billing/billingPortalGet.js`). An account with a synthetic bundle also gets the developer tools icon (`injectToggle` in `web/public/developer-mode.js`).

The code has a path for a bundle with the allocation `on-pass-on-subscription`: `ingestHandler` in `app/functions/account/passPost.js` answers `requiresSubscription` and grants nothing. No bundle in the catalogue has that allocation.

## Tokens

### What costs a token

| Activity | Tokens | Charged when |
| --- | --- | --- |
| `submit-vat` | 1 | HMRC accepts the return (`app/functions/hmrc/hmrcVatReturnPost.js`) |
| `self-employed` | 1 | HMRC accepts the quarterly update (`app/functions/hmrc/hmrcItsaSelfEmploymentPeriodPost.js` and the other period handlers) |
| `self-employed-year-end` | 1 | HMRC accepts the annual submission, the losses and claims, or the tax liability adjustments (`app/functions/hmrc/hmrcItsaSelfEmploymentAnnualPut.js` and the others) |
| `self-employed-final-declaration` | 1 | HMRC accepts the declaration (`app/functions/hmrc/hmrcItsaFinalDeclarationPost.js`) |
| `file-micro-entity-accounts`, `file-small-company-accounts` | 1 | Companies House accepts the accounts (`app/services/companiesHouseSubmissionStatus.js`) |
| `file-company-tax-return` | 1 | HMRC accepts the return (`app/services/hmrcCtSubmissionStatus.js`) |
| `generate-pass-digital`, `generate-pass-physical` | 10 | before the pass is made (`app/functions/account/passGeneratePost.js`) |

The costs are `tokenCost` in `web/public/submit.catalogue.toml`. Every other activity costs no token, such as reading VAT obligations and returns. Some of them carry a Stripe fee, such as the confirmation statement. Two filings have their own count:

- **Accounts and tax return together** cost two tokens. The accounts route checks for both before it sends anything (`alsoActivityIds` in `app/functions/companies-house/companiesHouseAccountsPost.js`).
- **Two tax returns for one long period** cost one token between them. Part 1 pays (`app/services/hmrcCtSubmissionStatus.js`).

### The check and the charge

1. Before a filing, `hasTokensForActivity` in `app/services/tokenEnforcement.js` looks for a bundle with enough tokens. With none, the route answers 403 with the reason `tokens_exhausted`. The check takes nothing.
2. After HMRC or Companies House accepts, `chargeTokenOnSuccess` in `app/services/tokenEnforcement.js` takes the tokens. It never throws. A filing that was accepted stays accepted when the charge fails.
3. `consumeToken` in `app/data/dynamoDbBundleRepository.js` adds to `tokensConsumed` in one conditional write. `recordTokenEvent` in the same file adds a line to `tokenEvents`, which `web/public/usage.page.js` shows.

`findQualifyingBundle` in `app/services/tokenEnforcement.js` picks the bundle that pays. It takes the first one that opens the activity, has not ended, and has the **whole** cost left. Tokens in two bundles do not add up for one activity.

An `unlimited` bundle always qualifies. `consumeTokenForActivity` in `app/services/tokenEnforcement.js` writes neither a count nor a token event for it.

### The bundle check is separate

`enforceBundles` in `app/services/bundleManagement.js` decides whether an account may use a path. It reads the ids of the stored bundles. `isLapsedBundle` in `app/services/productCatalog.js` stops the tokens of an ended bundle, so a filing that costs a token is refused.

### The balance

`retrieveUserBundles` in `app/functions/account/bundleGet.js` answers `tokensRemaining` for each bundle, and a total from `sumTokensRemaining` in `app/services/productCatalog.js`. An ended bundle counts 0, and an `unlimited` bundle adds nothing.

| Where a person sees it | File |
| --- | --- |
| Header | `web/public/widgets/auth-status.js` |
| Cost on a form | `web/public/widgets/submission-cost.js` |
| Activity buttons on the home page | `web/public/index.page.js` |
| Token usage page | `web/public/usage.page.js` |

### The refresh

A refresh sets `tokensConsumed` to 0. Unspent tokens do not carry over.

| What starts it | Function | Next refresh |
| --- | --- | --- |
| A read of `GET /api/v1/bundle` after `tokenResetAt` | `refreshBundleTokens` in `app/functions/account/bundleGet.js` | one interval from the read |
| A paid Stripe invoice | `handleInvoicePaid` in `app/functions/billing/billingWebhookPost.js` | one interval from the time the event is processed |

An invoice for a change of subscription, or one made before the present tokens were granted, starts no refresh.

No scheduled job refreshes tokens, and `hasTokensForActivity` does not. An account whose refresh is due stays at 0 until something reads its bundles through `GET /api/v1/bundle`, or Stripe reports a paid invoice.

The number of tokens after a refresh depends on the item:

| The bundle item | Tokens after the refresh |
| --- | --- |
| has its own `tokenRefreshInterval` (a campaign grant with tokens and an interval) | the same number as before |
| has none, but has the catalogue's tokens, and the catalogue's bundle has an interval | the catalogue's `tokensGranted` |
| has none, but has the catalogue's tokens, and the catalogue's bundle has no interval | no refresh |
| has none, and has a pass's own tokens (a campaign grant with tokens and no interval) | no refresh |

`hasCatalogueTokens` in `app/functions/account/bundleGet.js` tells the rows apart. It reads the item in this order:

1. An item with a `stripeSubscriptionId` has the catalogue's tokens.
2. An item with `tokensSetByPass` says so itself. A campaign grant of exactly the catalogue's number does not refresh, and a bundle with the catalogue's tokens goes on refreshing after the catalogue's number changes.
3. An item with no `tokensSetByPass` has the catalogue's tokens when its `tokensGranted` is the catalogue's number.

A bundle that does not refresh answers no `tokenResetAt`, and the pages show no refresh date for it.

## Passes that a customer made

### The list and its figures

`ingestHandler` in `app/functions/account/passMyPassesGet.js` lists the caller's passes, newest first: 20 by default and 50 at most. It leaves out deleted ones. The bundles page asks for 50 and shows them under My generated passes (`fetchMyGeneratedPasses` in `web/public/lib/generated-passes.js`) with the parts in `web/public/lib/pass-card.js`.

- `uses` is the live `useCount`. The other figures come from a nightly item that `handler` in `app/functions/analytics/passFiguresPublish.js` writes from the view `infra/main/resources/analytics/views/v_pass_performance.sql`.
- `toPassFigures` in `app/functions/account/passMyPassesGet.js` hides the counts of new accounts, filers, subscribers and charges while a pass has fewer than 3 new accounts. `toPassTotals` keeps the totals from giving a hidden count away.
- Each card shows the uses, new accounts, filed, subscribers, paid charges and last use, and a row of totals follows the list.
- The Post button opens the marketing site with the pass code (`marketingPostUrl` in `web/public/lib/pass-card.js`): `marketing.diyaccounting.co.uk` on prod, else `ci-marketing.diyaccounting.co.uk`.

### Delete

`expirePassAsDeleted` in `app/data/dynamoDbPassRepository.js` sets `deletedAt` and moves `validUntil` to now. The record stays. The condition on `issuedBy` stops one account from deleting another's pass. The tokens spent on the pass do not come back.

### Hold and release

A digital pass has no use cap and a `reviewLimit` of 1000.

1. The redemption that brings `useCount` to the limit succeeds. The next one gets `held_for_review` (`isHeldForReview` in `app/services/passService.js`).
2. `markHeld` in `app/services/passService.js` writes a pointer, which `web/public/operator/dashboard.page.js` lists through `GET /api/v1/pass/held`.
3. The operator presses Release, which adds 1000 to the limit (`RELEASE_RAISE_BY` in `web/public/operator/dashboard.page.js`). `releasePass` in `app/services/passService.js` can also set the limit or remove it. An operator's own held passes also have the Release button on the bundles page.

## Referrals

A referral pass links two accounts. The redeemer's first record of it is the referral claim, and `accrueCommission` in `app/services/commissionLedger.js` reads the claim each time that account pays an invoice.

1. `getReferralClaim` gives the pass code, and `getRedemption` gives the issuer (both in `app/data/dynamoDbPassRepository.js`).
2. The first paid invoice fixes the terms for this pair of accounts, in an anchor item (`putAnchorWithConversion` in `app/data/dynamoDbCommissionRepository.js`). A later change of tier or of `referrals.toml` does not change them. An anchor with no `annualRateBps` pays a year invoice by the months share.
3. Each invoice in the tier's months writes one line in the state `held`, with the gross, fee and net pence. The line's key is the invoice, so a repeated event writes nothing. A charge that is already refunded or disputed gets a line in the state `reversed`.

`accrueCommission` writes no line for an account whose actor is not `customer`, for a currency other than GBP, or for an account with no referral claim. On ci, a test user's test-mode invoice also counts (`testJourneyEnvironments` in `referrals.toml`). It records the payer's card fingerprint before it reads the claim, so an account with no claim is recorded too. A failure is logged and does not fail the webhook.

### The tiers

`referrals.toml` holds the terms. `resolveTierId` in `app/services/referralConfig.js` picks the tier: `family` for a marked account whose affiliate item has not ended, the tier of an **approved** affiliate, else `customer`.

| Tier | Share of net | Months | Year invoice | Paid as | Hold | Caps |
| --- | --- | --- | --- | --- | --- | --- |
| `customer` | 33% | 3 | 33% of 3 of its 12 months | credit on their own subscription | 30 days | 12 months' price of their bundle |
| `casual`, `creator` | 33% | 3 | 25% of the payment, once | cash by Stripe Connect | 120 days | £100 a month, £1,000 a tax year; £5 least payout |
| `family` | 100% | 1 | 25% of the payment, once | cash by bank transfer | 60 days | £1,000 a tax year |

- The hold counts from the payment (`releaseAt` in `app/services/commissionLedger.js`).
- A year invoice is one of 12 or more months. It pays once, when it starts inside the tier's months. A renewal after them pays nothing.
- The `customer` cap is 12 times the monthly price of the referrer's dearest live bundle (`creditCapPence` in `app/functions/account/commissionRelease.js`).
- `putFamilyAffiliate` marks the `family` accounts, from the list in the secret `{env}/submit/family-affiliate-emails` (`app/lib/familyAffiliates.js`). `.github/workflows/deploy-env-secrets.yml` sets the secret from the GitHub secret `FAMILY_AFFILIATE_EMAILS`.

The switches are in `[ledger]` in `referrals.toml`:

| Switch | Value | Effect |
| --- | --- | --- |
| `accrue` | true | a paid invoice writes lines; reversals run with it off too |
| `payCredit` | true | `handler` in `app/functions/account/commissionCreditPayout.js` moves credit to Stripe customer balances |
| `payCash` | false | `handler` in `app/functions/account/commissionCashPayout.js` moves no money |

### The life of a line

| State | What moves it there |
| --- | --- |
| `held` | `accrueCommission` in `app/services/commissionLedger.js`, on a paid invoice |
| `payable` | `releaseCommissions` in `app/functions/account/commissionRelease.js`, each day, after the hold |
| `paid` | `handler` in `app/functions/account/commissionCreditPayout.js`, on the first of each month, for credit |
| `reversed` | `reverseCommissionForCharge` in `app/services/commissionLedger.js`, on a refund or a dispute |

- A partial refund reverses the whole line. A line that was already paid keeps its state, and a new `payable` line takes the amount back.
- The release adds the line's amount to the cap totals in the same transaction (`releaseLine` in `app/data/dynamoDbCommissionRepository.js`). A reversal of a `payable` line takes it out of them.
- A credit line becomes a negative balance transaction on the referrer's Stripe customer, with an idempotency key made from the line. A referrer with no customer or no live subscription keeps the line `payable`.
- A reversal of paid credit debits what is left of the credit on the customer balance.
- The cash job pays the `connect` tiers alone. The operator pays a `family` line by bank transfer, from the figure "Family payable this month, to transfer" (`web/public/operator/dashboard.page.js`). No job marks that line `paid`.
- A referrer sees totals through `ingestHandler` in `app/functions/account/commissionMineGet.js`.

`evaluateHolds` in `app/functions/account/commissionRelease.js` keeps a due line `held` for these reasons, and `releaseCommissions` in the same file adds the caps. The line records its reasons, and the next daily run looks again.

| Reason | Meaning |
| --- | --- |
| `volume` | one pass brought in more conversions in a day than `volumeHoldConversionsPerDay` (5) |
| `card_referrer` | the referrer paid with the same card |
| `card_shared` | another account paid with the same card |
| `customer_predates_referral` | the Stripe customer is older than the redemption |
| `early_cancel` | the subscription ended within `earlyCancelDays` (30) of the first payment |
| `affiliate_not_approved` | a cash tier, and the referrer is not an approved affiliate; this includes `family` |
| `no_subscription` | a credit tier, and the referrer has no live subscription |
| `cap_month`, `cap_tax_year`, `cap_credit` | the line would pass a cap of the tier |

### Affiliates

| Route | Handler file | What it does |
| --- | --- | --- |
| `POST /api/v1/affiliate/application` | `app/functions/account/affiliateApplicationPost.js` | the person applies, or an approved one withdraws |
| `GET /api/v1/affiliate/application` | `app/functions/account/affiliateApplicationGet.js` | the person reads their state, tier, terms and Stripe status |
| `POST /api/v1/affiliate` | `app/functions/account/affiliatePost.js` | an operator sets the tier and the state |
| `GET /api/v1/affiliate` | `app/functions/account/affiliateGet.js` | an operator reads one affiliate by `referrerHash` |

1. A person presses "Apply with Stripe" under "Become an affiliate" on the bundles page. `createConnectAccount` in `app/services/affiliateConnect.js` makes a GB Express Connect account, and the answer holds a Stripe-hosted onboarding link. The affiliate item takes the state `applied` and the tier `casual`.
2. A read asks Stripe for the account's status while the state is `applied`, and after approval until transfers are active (`needsAccountRefresh` in `app/services/affiliateConnect.js`).
3. An operator sets the tier and the state (`applied`, `approved` or `ended`) on the bundles page. Approval of a tier that Connect pays needs a Connect account with its details submitted, else the answer is 409.
4. An approved affiliate can withdraw, which sets the state `ended`. A family affiliate cannot, because the family list sets that status.

The state `applied` earns the `customer` tier. Section 22 of `web/public/terms.html` states the terms.

### What the operator sees

`web/public/operator/dashboard.page.js` shows the passes held for review, the operators, and a table of the family affiliates: passes generated, link clicks, redeemed and converted to paid. The operators are the emails in the secret `{env}/submit/operator-emails` (`app/lib/operators.js`).

## Stored data

`DataStack.java` (`infra/main/java/co/uk/diyaccounting/submit/stacks/DataStack.java`) makes the tables, and `DataNames.java` (`infra/main/java/co/uk/diyaccounting/submit/names/DataNames.java`) names them.

| Table | Holds |
| --- | --- |
| `<environment>-env-passes` | passes and the items below |
| `<environment>-env-bundles` | one item for each account and bundle, with its tokens |
| `<environment>-env-bundle-capacity` | the count for each capped bundle |
| `<environment>-env-commissions` | commission lines and their pointers |

The passes table has the key `pk` and one index, `issuedBy-index`, on `issuedBy` and `createdAt`.

| `pk` | Written by, in `app/data/dynamoDbPassRepository.js` | Purpose |
| --- | --- | --- |
| `pass#<code>` | `putPass` | the pass |
| `redemption#<code>#<hashedSub>` | `addRedemption` | how many times one account redeemed one pass |
| `referral#<hashedSub>` | `putReferralClaim` | the one referral pass of an account |
| `held#<code>` | `putHeldPointer` | a pass held for review; `issuedBy` is the constant `held` |
| `campaign#<code>` | `putCampaignPointer` | a campaign pass; `issuedBy` is the constant `campaign` |
| `figures#<code>` | `putPassFigures` | the nightly figures |
| `affiliate#<hashedSub>` | `putAffiliate` | tier and state |
| `family#<hashedSub>`, `familyemail#<emailKey>` | `putFamilyAffiliate` | the family markers |

A campaign pass has no `issuedBy`, because an issuer would make it a referral pass. The pointers let the operator pages list passes with a query and no scan.

### Retention

`app/lib/recordRetention.js` sets the `ttl`.

| Record | Deleted | Function |
| --- | --- | --- |
| Test pass, or a pass made by a test account | 2 days after it is made | `passRetention` |
| Pass with an end date | 30 days after `validUntil` | `passRetention` |
| Pass with no end date | 30 days after the use that reaches `maxUses`; until then, and always with no `maxUses`, it stays | `lastUseRetention` |
| Figures | 13 months after they are computed | `figuresRetention` |
| Bundle | 1 month after `expiry`; 2 days for a test account | `bundleRetention` |

A pass whose record has gone answers `not_found`, not `expired`. The `referral#`, `redemption#`, `affiliate#` and `family#` items have no `ttl`, because the commission ledger reads them. A `held#` or `campaign#` pointer takes the `ttl` of its pass.

`stampBundleRetention` in `app/data/dynamoDbBundleRepository.js` gives a customer's bundle with no `expiry` no `ttl`.

### Analytics

`projectPass` in `app/functions/analytics/dynamoStreamToFirehose.js` sends table changes to the lake. It hashes the key of a pass, so an unused code never leaves the table. A redemption item sends its code in clear.

| View in `infra/main/resources/analytics/views/` | Shows |
| --- | --- |
| `v_pass_performance.sql` | the figures of each pass |
| `v_pass_issuer_daily.sql` | passes made, links opened, redeemed and paid, by issuer and day |
| `v_pass_redemptions_daily.sql` | passes issued and redeemed, by pass type and day |
| `v_affiliate_commissions_monthly.sql` | commission held, payable, paid and reversed, and the count of lines, by month of the charge and tier; live mode only |

A reversal of a paid line counts in `reversed_pence`, and the original line stays in `paid_pence`.

### Erasure

`passRowsToErase` in `scripts/delete-user-data.js` picks what an erasure does to the items that hold a person's hashed sub:

| Item | Erasure |
| --- | --- |
| `referral#<hashedSub>` | deleted |
| `redemption#<code>#<hashedSub>` | deleted; the pass keeps its `useCount` |
| `family#<hashedSub>` and its `familyemail#<emailKey>` | deleted; the second is found only while the email is on the family list |
| `pass#<code>` that the person made | loses `issuedBy`, and still works |
| `affiliate#<hashedSub>` | stays, because the commission ledger names it |
| another person's redemption of the person's pass | keeps the person's hash in `issuedBy`, where the ledger finds the referrer |
| `held#<code>` of the person's pass | keeps the person's hash in `passIssuedBy` |

The same script deletes the person's bundles, subscription rows, activity charges and practice clients, and moves their receipts to an anonymised copy.

The erasure and the export run as workflows (`delete-user-data-by-email.yml`, `delete-user-data.yml`, `export-user-data.yml`). Each takes the request id that `node scripts/data-subject.js request <ci|prod>` prints. The export goes to the `user-data-exports/` folder of the environment's private exports bucket for 30 days.

`scripts/export-user-data.js` gives a person the first five rows. `passItemForExport` leaves out another person's hashed sub, the hash of the email that a pass is restricted to, and an email address in the notes.

## Passes on your machine

1. Start the simulator on port 3000: `TEST_SERVER_HTTP_PORT=3000 npm run start:simulator`. With no port named, as in `npm start`, the web server takes a free port and prints `Listening at` with its address. The sign-in still returns to port 3000 then, so name the port (`scripts/start-simulator.sh`, `app/functions/non-lambda-mocks/mockAuthUrlGet.js`).
2. Open `http://localhost:3000/auth/login.html` and choose "Continue with mock-oauth2-server".
3. Type any user name. In the claims box, type `{"email": "synthetic-me@test.diyaccounting.co.uk"}`, an email that the admin route admits. The page is `app/http-simulator/routes/local-oauth.js`.
4. For a campaign pass, use an email from `OPERATOR_EMAILS` in `.env.simulator` instead.
5. In the browser console, make a pass:

   ```js
   await (await fetchWithIdToken("/api/v1/pass/admin", {
     method: "POST",
     headers: { "Content-Type": "application/json" },
     body: JSON.stringify({ passTypeId: "day-guest-test-pass", bundleId: "day-guest", validityPeriod: "P1D" }),
   })).json();
   ```

6. Open `/pass.html?pass=<code>` with the code from the answer.

The tables are in memory (`scripts/start-simulator.sh`), and `ensurePassesTableExists` in `app/bin/dynamodb.js` makes the passes table with its index. `registerSimulatorCommissionRoutes` in `app/bin/simulatorCommissionRoutes.js` adds a route that plays paid invoices, refunds and releases for referrals. `app/functions/non-lambda-mocks/mockBilling.js` stands in for Stripe Checkout: it grants the bundle at once and returns to the bundles page with `checkout=success`.

## Tests

| Subject | Test |
| --- | --- |
| Pass rules | `app/unit-tests/services/passService.test.js`, `app/unit-tests/services/passGrantRule.test.js` |
| Redemption and its refusals | `app/unit-tests/functions/passPost.test.js`, `app/system-tests/passRedemption.system.test.js` |
| Making passes | `app/unit-tests/functions/passGeneratePost.test.js`, `app/unit-tests/functions/passAdminPost.test.js`, `app/unit-tests/scripts/generatePass.test.js` |
| Token check and charge | `app/unit-tests/services/tokenEnforcement.test.js`, `app/unit-tests/services/tokenEnforcement.consumption.test.js`, `app/system-tests/tokenConsumption.system.test.js` |
| Refresh | `app/unit-tests/functions/bundleGet.handler.test.js` |
| Commission | `app/unit-tests/services/commissionLedger.test.js`, `app/system-tests/commissionJourneys.system.test.js` |
| Pages | `web/browser-tests/pass.browser.test.js`, `web/browser-tests/passRedeemer.browser.test.js`, `web/browser-tests/operatorCampaignPasses.browser.test.js` |

The behaviour tests drive the site in a browser. Each has a `-simulator` script, which runs on your machine:

| Script in `package.json` | Test file |
| --- | --- |
| `test:passRedemptionBehaviour-simulator` | `behaviour-tests/passRedemption.behaviour.test.js` |
| `test:generatePassActivityBehaviour-simulator` | `behaviour-tests/generatePassActivity.behaviour.test.js` |
| `test:tokenEnforcementBehaviour-simulator` | `behaviour-tests/tokenEnforcement.behaviour.test.js` |
| `test:tokenRefreshBehaviour-simulator` | `behaviour-tests/tokenRefresh.behaviour.test.js` |
| `test:commissionJourneysBehaviour-simulator` | `behaviour-tests/commissionJourneys.behaviour.test.js` |
| `test:paymentBehaviour-simulator` | `behaviour-tests/payment.behaviour.test.js` |

`behaviour-tests/payment.behaviour.test.js` follows one customer from a guest pass to a subscription:

1. Sign in and clear the bundles.
2. Get `day-guest` through a test pass, with 3 tokens, and use them up.
3. See "Insufficient tokens" on the activity button, and `resident-vat` on the bundles page.
4. Subscribe to `resident-vat` through the checkout. The proxy, ci and prod lanes use Stripe test mode with the card `4242 4242 4242 4242`.
5. Submit a VAT return to the HMRC sandbox, and see 99 tokens left and the entry on the usage page.
6. With real Stripe, cancel in the portal. On the simulator, change `resident-vat` to `resident-pro` instead.

The test also has `-proxy`, `-ci` and `-prod` scripts. The proxy lane needs `stripe listen`.

`ensureBundleViaPassApi` in `behaviour-tests/steps/behaviour-bundle-steps.js` makes and redeems a pass for a test. `TEST_PASS_TYPES` in `scripts/redeem-test-pass.js` lists the pass types that a test lane can redeem before its run.
