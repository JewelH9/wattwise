grant usage on schema public to anon, authenticated;

-- Remove the powers Supabase grants by default and we never use.
-- (TRUNCATE in particular ignores RLS.)
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- Read access for logged-in users (rows still filtered by RLS)
grant select on
  public.profiles,
  public.devices,
  public.readings,
  public.readings_hourly,
  public.alerts,
  public.bill_predictions,
  public.appliance_events,
  public.tariffs
to authenticated;

-- Not granted on purpose:
--   baselines -> only the AI worker (service key) uses it
--   anon      -> no table access at all; it can only call ingest_readings