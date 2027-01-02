-- SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0
-- Copyright (C) 2006-2026 DIY Accounting Limited

-- Paying subscribers each month by acquisition source and bundle: active base, MRR, ARR and the cash
-- that came in.
--
-- A live, paid charge for a subscription bundle covers the months it pays for: the month of a monthly
-- charge, or twelve months from the month of a yearly one. Its customer is a paying subscriber in each
-- of them. A full refund ends the cover with the month before it. The end of the subscription does the
-- same, except that the month of the charge itself stays. A month after the present one has no row.
-- MRR is each charge net of refunds divided by the months it covers; ARR is twelve times MRR. cash_gbp
-- is what the month's own charges brought in, net of refunds made up to the end of the month.
--
-- A charge names its customer and bundle, which stripe_subscriptions joins to a subscription. Its
-- billing interval is the one in the first daily snapshot from the day of the charge that has one, so
-- a later change from monthly to yearly leaves an earlier charge as it was. A charge whose interval no
-- snapshot gives counts as a subscriber in its own month alone, and mrr_gbp and arr_gbp of its row are
-- NULL, because they are not known. A subscription that changes its bundle counts once a month, under the
-- bundle of its latest charge.
--
-- The subscription's id is the dynamo_subscriptions subscription_id, which carries the hashed_sub that
-- dynamo_bundles keys its acquisition columns on. dynamo_bundles holds one change record per write, and
-- the bundle that carried the acquisition (a day pass) is not the paid bundle, so acquisition joins on
-- hashed_sub alone: the earliest record naming a source (utm_source, gclid, msclkid or ref) wins, and a
-- landing-time-only record names none. Accounts with no sourced record report source 'unknown'.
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
subscription_owner AS (
  SELECT subscription_id, arbitrary(hashed_sub) AS hashed_sub
  FROM   aliased_dynamo_subscriptions
  WHERE  hashed_sub IS NOT NULL
  GROUP  BY subscription_id),
customer_account AS (
  SELECT s.customer,
         s.bundle_id,
         arbitrary(o.hashed_sub) AS hashed_sub
  FROM   aliased_stripe_subscriptions s
  JOIN   subscription_owner o ON o.subscription_id = s.id
  GROUP  BY s.customer, s.bundle_id),
full_refunds AS (
  SELECT json_extract_scalar(detail_json, '$.chargeId') AS charge_id,
         min(date(date_trunc('month', event_ts))) AS refund_month
  FROM   activity_events_all
  WHERE  event = 'charge-refunded' AND json_extract_scalar(detail_json, '$.fullyRefunded') = 'true'
  GROUP  BY 1),
paid_charges AS (
  SELECT c.id,
         c.customer,
         c.bundle_id,
         c.created,
         date(date_trunc('month', from_unixtime(c.created))) AS paid_month,
         c.amount - CASE WHEN c.refunded THEN 0 ELSE c.amount_refunded END AS net_minor,
         r.refund_month
  FROM   aliased_stripe_charges c
  LEFT JOIN full_refunds r ON r.charge_id = c.id
  WHERE  c.livemode = true
    AND  c.paid = true
    AND  (c.refunded = false OR r.refund_month IS NOT NULL)
    AND  c.bundle_id IN ('resident-vat', 'resident-ltd', 'resident-pro', 'resident-tax-agent')),
charge_subscription AS (
  SELECT c.id AS charge_id,
         date(from_unixtime(c.created)) AS paid_day,
         max_by(s.id, s.created) AS subscription_id
  FROM   paid_charges c
  JOIN   aliased_stripe_subscriptions s
         ON s.customer = c.customer AND s.bundle_id = c.bundle_id AND s.created <= c.created + 3600
  GROUP  BY 1, 2),
charge_interval AS (
  SELECT cs.charge_id, min_by(s.price_interval, s.dt) AS price_interval
  FROM   charge_subscription cs
  JOIN   aliased_stripe_subscriptions s ON s.id = cs.subscription_id AND s.dt >= cs.paid_day
  WHERE  s.price_interval IS NOT NULL
  GROUP  BY cs.charge_id),
subscription_end AS (
  SELECT id, date(date_trunc('month', from_unixtime(max_by(ended_at, dt)))) AS end_month
  FROM   aliased_stripe_subscriptions
  GROUP  BY id),
charge_cover AS (
  SELECT c.*,
         coalesce(cs.subscription_id, c.id) AS cover_id,
         e.end_month,
         CASE i.price_interval WHEN 'month' THEN 1 WHEN 'year' THEN 12 END AS months_covered
  FROM   paid_charges c
  LEFT JOIN charge_subscription cs ON cs.charge_id = c.id
  LEFT JOIN charge_interval i ON i.charge_id = c.id
  LEFT JOIN subscription_end e ON e.id = cs.subscription_id),
covered_months AS (
  SELECT date_add('month', n, c.paid_month) AS month,
         c.customer,
         max_by(c.bundle_id, c.created) OVER (PARTITION BY c.cover_id, date_add('month', n, c.paid_month)) AS bundle_id,
         c.months_covered IS NULL AS interval_unknown,
         c.net_minor / cast(c.months_covered AS double) AS monthly_minor
  FROM   charge_cover c
  CROSS JOIN UNNEST(sequence(0, coalesce(c.months_covered, 1) - 1)) AS t(n)
  WHERE  date_add('month', n, c.paid_month) <= current_date
    AND  (c.refund_month IS NULL OR date_add('month', n, c.paid_month) < c.refund_month)
    AND  (n = 0 OR c.end_month IS NULL OR date_add('month', n, c.paid_month) < c.end_month)),
month_figures AS (
  SELECT month, customer, bundle_id, customer AS subscriber, interval_unknown, monthly_minor, cast(0 AS bigint) AS cash_minor
  FROM   covered_months
  UNION ALL
  SELECT paid_month, customer, bundle_id, NULL, false, 0e0, net_minor
  FROM   paid_charges
  WHERE  refund_month IS NULL OR refund_month > paid_month)
SELECT f.month,
       coalesce(a.utm_source,
                CASE WHEN a.gclid IS NOT NULL THEN 'google-ads'
                     WHEN a.msclkid IS NOT NULL THEN 'bing-ads'
                     WHEN a.ref IS NOT NULL THEN 'ref:' || a.ref END,
                'unknown') AS source,
       f.bundle_id,
       count(DISTINCT f.subscriber) AS active_subscribers,
       CASE WHEN NOT bool_or(f.interval_unknown) THEN round(sum(f.monthly_minor) / 100, 2) END AS mrr_gbp,
       CASE WHEN NOT bool_or(f.interval_unknown) THEN round(sum(f.monthly_minor) * 12 / 100, 2) END AS arr_gbp,
       round(sum(f.cash_minor) / 1e2, 2) AS cash_gbp
FROM   month_figures f
LEFT JOIN customer_account ca ON ca.customer = f.customer AND ca.bundle_id = f.bundle_id
LEFT JOIN acquisition a ON a.hashed_sub = ca.hashed_sub
GROUP  BY 1, 2, 3
