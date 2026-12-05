-- Aggregates computed in the database, so the app downloads days and totals instead of event rows.
-- Each returns a single JSON value, which the API's 1000-row response cap cannot truncate.

-- Distinct days with an event in [from_date, to_date], oldest first; only one kind when event_kind is given.
CREATE OR REPLACE FUNCTION public.activity_days(from_date date, to_date date, event_kind text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_agg(day ORDER BY day), '[]'::jsonb)
  FROM (
    SELECT DISTINCT occurred_on AS day
    FROM public.activity_events
    WHERE occurred_on BETWEEN from_date AND to_date
      AND (event_kind IS NULL OR kind = event_kind)
  ) days;
$$;

-- Sum of value per kind for events in [from_date, to_date], as one object: {"commit_pushed": 12, ...}.
CREATE OR REPLACE FUNCTION public.activity_kind_totals(from_date date, to_date date)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT coalesce(jsonb_object_agg(kind, total), '{}'::jsonb)
  FROM (
    SELECT kind, sum(coalesce(value, 0)) AS total
    FROM public.activity_events
    WHERE occurred_on BETWEEN from_date AND to_date
    GROUP BY kind
  ) totals;
$$;

-- Only the server (service role) calls these.
REVOKE EXECUTE ON FUNCTION public.activity_days(date, date, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.activity_kind_totals(date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activity_days(date, date, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.activity_kind_totals(date, date) TO service_role;
