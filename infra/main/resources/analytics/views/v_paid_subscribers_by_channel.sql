-- SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
-- Copyright (C) 2006-2026 DIY Accounting Limited

-- Paying subscribers each month by acquisition source and bundle: active base, MRR, ARR and the cash
-- that came in.
--
-- active_subscribers, mrr_gbp and arr_gbp come from the subscriptions alone. A live subscription counts
-- once in each month from its start to its end, under the bundle and the price of the plan that runs on
-- the month's last day, or on its own last day when it ends in the month. A yearly price counts a
-- twelfth. A subscription that ends in a month in which the same account runs another to the month's end
-- gives way to that one. ARR is twelve times MRR.
--
-- The plan of a day is the latest daily row of the subscription up to that day. A month before its first
-- row takes that first row. A row of before price_interval says its interval by the length of its period.
--
-- An unpaid renewal counts while Stripe tries the payment again (past_due), because the customer keeps
-- the bundle then. It counts no more when Stripe stops trying (unpaid). A refund without an end of the
-- subscription changes cash_gbp alone, because the bundle stays and the next renewal is the whole price.
-- The price is the plan's own: a coupon or a discount would lower cash_gbp and not mrr_gbp.
--
-- cash_gbp is the month's charges less the month's refunds and disputes: money that goes back belongs to
-- the month it goes, under the bundle of its charge, and money that a won dispute or a failed refund
-- returns to the month it returns, as in v_revenue_daily. A month can be below zero. Each comes from its
-- balance transaction, whose charge_id names the charge. The charge-refunded event stands for a full
-- refund whose balance transaction names no charge, and for no other.
--
-- The source is the account's: dynamo_subscriptions gives a subscription its hashed_sub, which
-- dynamo_bundles keys its acquisition columns on. The earliest bundle record naming a source
-- (utm_source, gclid, msclkid or ref) wins; a landing-time-only record names none. Accounts with no
-- sourced record report source 'unknown'.
CREATE OR REPLACE VIEW v_paid_subscribers_by_channel AS
WITH acquisition AS (
  SELECT hashed_sub,
         min_by(acq_utm_source, change_ts) AS utm_source,
         min_by(acq_gclid, change_ts)      AS gclid,
         min_by(acq_msclkid, change_ts)    AS msclkid,
         min_by(acq_ref, change_ts)        AS ref
  FROM   aliased_dynamo_bundles
  WHERE  acq_utm_source IS NOT NULL OR acq_gclid IS NOT NULL OR acq_msclkid IS NOT NULL OR acq_ref IS NOT NULL
  GROUP  BY hashed_sub),
customer_account AS (
  SELECT s.customer, arbitrary(o.hashed_sub) AS hashed_sub
  FROM   aliased_stripe_subscriptions s
  JOIN   aliased_dynamo_subscriptions o ON o.subscription_id = s.id
  WHERE  o.hashed_sub IS NOT NULL
  GROUP  BY s.customer),
subscriptions AS (
  SELECT s.id,
         s.customer,
         coalesce(arbitrary(a.hashed_sub), s.customer) AS account,
         date(from_unixtime(min(s.created))) AS first_day,
         date(from_unixtime(max(s.ended_at))) AS end_day
  FROM   aliased_stripe_subscriptions s
  LEFT JOIN customer_account a ON a.customer = s.customer
  GROUP  BY s.id, s.customer
  HAVING bool_or(s.livemode)),
subscription_months AS (
  SELECT s.*, date(m.month) AS month, least(last_day_of_month(m.month), coalesce(s.end_day, current_date), current_date) AS last_day
  FROM   subscriptions s
  CROSS JOIN UNNEST(sequence(date_trunc('month', s.first_day),
                             least(coalesce(s.end_day, current_date), current_date), INTERVAL '1' MONTH)) AS m(month)),
plans AS (
  SELECT m.month, m.customer, m.account,
         coalesce(date_trunc('month', m.end_day) = m.month, false) AS ends_here,
         coalesce(max_by(p.plan, p.dt) FILTER (WHERE p.dt <= m.last_day), min_by(p.plan, p.dt)) AS plan
  FROM   subscription_months m
  JOIN   (SELECT id, dt,
                 cast(ROW(bundle_id, status, unit_amount,
                          CASE WHEN price_interval = 'year' THEN 12
                               WHEN price_interval = 'month' THEN 1
                               WHEN price_interval IS NULL AND current_period_end - current_period_start > 32 * 86400 THEN 12
                               WHEN price_interval IS NULL AND current_period_end > current_period_start THEN 1 END)
                      AS ROW(bundle_id varchar, status varchar, price_minor bigint, months integer)) AS plan
          FROM   aliased_stripe_subscriptions) p ON p.id = m.id
  GROUP  BY m.id, m.month, m.customer, m.account, m.end_day),
running_plans AS (
  SELECT *, bool_or(NOT ends_here) OVER (PARTITION BY account, month) AS account_runs_on
  FROM   plans
  WHERE  plan.status IN ('active', 'trialing', 'past_due') OR (plan.status = 'canceled' AND ends_here)),
paid_charges AS (
  SELECT id, customer, bundle_id, amount, date(date_trunc('month', from_unixtime(created))) AS month
  FROM   aliased_stripe_charges
  WHERE  livemode = true AND paid = true),
returned AS (
  SELECT charge_id, date(date_trunc('month', from_unixtime(created))) AS month, sum(amount) AS amount
  FROM   stripe_balance_transactions
  WHERE  charge_id IS NOT NULL
    AND  (type IN ('refund', 'payment_refund', 'refund_failure') OR (type = 'adjustment' AND regexp_like(source_id, '^d[pu]_')))
  GROUP  BY 1, 2),
named_refunds AS (
  SELECT charge_id FROM stripe_balance_transactions WHERE charge_id IS NOT NULL AND type IN ('refund', 'payment_refund')),
full_refund_events AS (
  SELECT json_extract_scalar(detail_json, '$.chargeId') AS charge_id, min(date(date_trunc('month', event_ts))) AS month
  FROM   activity_events_all
  WHERE  event = 'charge-refunded' AND json_extract_scalar(detail_json, '$.fullyRefunded') = 'true'
  GROUP  BY 1),
figures AS (
  SELECT month, customer, plan.bundle_id AS bundle_id, customer AS subscriber, plan.months IS NULL AS interval_unknown,
         plan.price_minor / cast(plan.months AS double) AS monthly_minor, cast(0 AS bigint) AS cash_minor
  FROM   running_plans
  WHERE  NOT (ends_here AND account_runs_on)
  UNION ALL
  SELECT month, customer, bundle_id, NULL, false, 0e0, amount FROM paid_charges
  UNION ALL
  SELECT r.month, c.customer, c.bundle_id, NULL, false, 0e0, r.amount
  FROM   returned r JOIN paid_charges c ON c.id = r.charge_id
  UNION ALL
  SELECT e.month, c.customer, c.bundle_id, NULL, false, 0e0, -c.amount
  FROM   full_refund_events e JOIN paid_charges c ON c.id = e.charge_id
  WHERE  c.id NOT IN (SELECT charge_id FROM named_refunds))
SELECT f.month,
       coalesce(a.utm_source,
                CASE WHEN a.gclid IS NOT NULL THEN 'google-ads'
                     WHEN a.msclkid IS NOT NULL THEN 'bing-ads'
                     WHEN a.ref IS NOT NULL THEN 'ref:' || a.ref END,
                'unknown') AS source,
       f.bundle_id,
       count(DISTINCT f.subscriber) AS active_subscribers,
       if(NOT bool_or(f.interval_unknown), round(sum(f.monthly_minor) / 100, 2)) AS mrr_gbp,
       if(NOT bool_or(f.interval_unknown), round(sum(f.monthly_minor) * 12 / 100, 2)) AS arr_gbp,
       round(sum(f.cash_minor) / 1e2, 2) AS cash_gbp
FROM   figures f
LEFT JOIN customer_account ca ON ca.customer = f.customer
LEFT JOIN acquisition a ON a.hashed_sub = ca.hashed_sub
WHERE  f.bundle_id IN ('resident-vat', 'resident-ltd', 'resident-se', 'resident-pro', 'resident-tax-agent')
GROUP  BY 1, 2, 3
HAVING count(DISTINCT f.subscriber) > 0 OR sum(f.cash_minor) <> 0
