-- SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
-- Copyright (C) 2006-2026 DIY Accounting Limited

-- @capability DATA-28 SQL views: revenue and subscription
-- - **Use when:** a question is about Stripe revenue, subscription renewals/cancellations, purchase reconciliation or pass redemptions.
-- - **Does:** Five Athena views answer money questions. They cover daily Stripe revenue by product, and subscription renewals and cancellations from the change log. They also cover a daily GA4/Stripe/activity-event purchase reconciliation, and passes issued versus redeemed.
-- - **Run:** no command; see Does and Entry
-- - **Entry:** `infra/main/resources/analytics/views/v_revenue_daily.sql:`
-- - **Files:** infra/main/resources/analytics/views/v_revenue_daily.sql, infra/main/resources/analytics/views/v_subscription_renewals_daily.sql, infra/main/resources/analytics/views/v_subscription_cancellations_daily.sql, infra/main/resources/analytics/views/v_purchase_reconciliation_daily.sql, infra/main/resources/analytics/views/v_pass_redemptions_daily.sql
-- - **Keywords:** revenue daily, subscription renewals, subscription cancellations, purchase reconciliation, pass redemptions, stripe revenue
-- - **Related:** DATA-09, DATA-10
-- @end-capability

-- How much money arrived each day, by product, from Stripe and PayPal?
--
-- A refund belongs to the day it is made, as a negative amount under the product of the receipt that it
-- gives back. The day of the receipt keeps the whole receipt, and charges counts receipts only.
--
-- Stripe: a receipt comes from the charges table, because a charge carries bundle_id (the product) and
-- a balance transaction does not. A refund comes from its balance transaction, which has its own day and
-- amount, and a refund that fails gives the amount back. A dispute follows the same rule: its money goes on
-- the day of its adjustment, with Stripe's fee in net_revenue_gbp, and a won one returns it on the day of
-- the second adjustment. The amount_refunded of a charge is not read: it
-- is the same money, as it stood when the charge was. charge_id names the charge of a refund or a dispute;
-- one whose row has none counts under 'unknown'. Amounts are minor units; divide by 100 once, here, rather
-- than in every caller. Stripe test-mode traffic lives under separate test-mode API keys and never
-- reaches these tables, so no actor-style filter applies.
--
-- PayPal: settled receipts, labelled donation-paypal (a donation payment) or
-- paypal-other-receipt (any other incoming payment), and refunds as negative rows. amount is
-- already pounds, gross of PayPal's fee: for a receipt in another currency it is the pound
-- figure PayPal's conversion credited (the pull job leaves out a receipt it cannot match to a
-- conversion). A refund row names its receipt in refund_of and takes that receipt's product.
-- The table is empty in an environment with no PayPal credentials.
--
-- net_revenue_gbp is revenue_gbp after payment fees. Stripe's fee comes from the charge's balance
-- transaction (joined on source_id) and stays whole, because Stripe does not return the fee on a
-- refund; a charge whose balance transaction has not landed yet carries no fee until it does.
-- PayPal's fee comes from the receipt row; a refund row carries no fee.
CREATE OR REPLACE VIEW v_revenue_daily AS
WITH stripe_fees AS (
  SELECT source_id, max(fee) AS fee_minor
  FROM   stripe_balance_transactions
  WHERE  type IN ('charge', 'payment')
  GROUP  BY source_id
),
stripe_movements AS (
  SELECT c.created, c.bundle_id, 1 AS charges, c.amount AS gross_minor, c.amount - coalesce(f.fee_minor, 0) AS net_minor
  FROM   stripe_charges c
  LEFT   JOIN stripe_fees f ON f.source_id = c.id
  WHERE  c.paid = true
  UNION ALL
  SELECT t.created, c.bundle_id, 0, t.amount, t.net
  FROM   stripe_balance_transactions t
  LEFT   JOIN stripe_charges c ON c.id = t.charge_id
  WHERE  t.type IN ('refund', 'payment_refund', 'refund_failure')
     OR  (t.type = 'adjustment' AND regexp_like(t.source_id, '^d[pu]_'))
)
SELECT date(from_unixtime(created)) AS day,
       coalesce(bundle_id, 'unknown') AS product,
       sum(charges) AS charges,
       sum(gross_minor) / 100.0 AS revenue_gbp,
       sum(net_minor) / 100.0 AS net_revenue_gbp
FROM   stripe_movements
GROUP  BY 1, 2
UNION ALL
SELECT date(date_parse(p.date, '%Y-%m-%d')) AS day,
       coalesce(p.product, o.product, 'paypal-other-receipt') AS product,
       count_if(p.refund_of IS NULL) AS charges,
       sum(p.amount) AS revenue_gbp,
       sum(p.amount - CASE WHEN p.refund_of IS NULL THEN coalesce(p.fee, 0) ELSE 0 END) AS net_revenue_gbp
FROM   paypal_donations p
LEFT   JOIN paypal_donations o ON p.refund_of = o.id
GROUP  BY 1, 2
