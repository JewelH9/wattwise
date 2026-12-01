create table public.readings_minute (
  device_id     uuid not null references public.devices(id) on delete cascade,
  minute_start  timestamptz not null,
  avg_power_w   real not null,
  max_power_w   real not null,
  min_power_w   real not null,
  avg_voltage_v real not null,
  sample_count  smallint not null,
  primary key (device_id, minute_start)
);
alter table public.readings_minute enable row level security;
-- New tables get broad default privileges in Supabase. Remove them explicitly.
revoke all on table public.readings_minute from anon, authenticated;
grant all on table public.readings_minute to service_role;

-- ---------- Per-device AI status shown in the app ----------
create table public.device_insights (
  device_id            uuid primary key references public.devices(id) on delete cascade,
  detector             text not null default 'learning',   -- 'learning' or 'ml'
  days_of_data         real not null default 0,
  learning_days_needed smallint not null default 21,
  always_on_w          real,
  always_on_prev_w     real,
  updated_at           timestamptz not null default now()
);
alter table public.device_insights enable row level security;
revoke all on table public.device_insights from anon, authenticated;
grant select on table public.device_insights to authenticated;
grant all on table public.device_insights to service_role;

create policy "insights: read own devices" on public.device_insights
  for select to authenticated
  using (device_id in (select id from public.devices where user_id = (select auth.uid())));

-- ---------- Forecast now carries an uncertainty range ----------
alter table public.bill_predictions
  add column if not exists units_low    real,
  add column if not exists units_high   real,
  add column if not exists amount_low   numeric(10,2),
  add column if not exists amount_high  numeric(10,2),
  add column if not exists days_of_data smallint,
  add column if not exists cycle_start  timestamptz;

-- Be explicit about what the worker (service_role) may do
grant select         on table public.devices, public.tariffs                to service_role;
grant select, insert on table public.alerts, public.bill_predictions        to service_role;

-- ---------- Raw readings -> 1-minute rows (idempotent, safe to re-run) ----------
create or replace function public.rollup_minutes(p_minutes int default 240)
returns int
language plpgsql
set search_path = public
as $$
declare
  v_from  timestamptz := date_trunc('minute', now() - make_interval(mins => p_minutes));
  v_count int;
begin
  insert into public.readings_minute
    (device_id, minute_start, avg_power_w, max_power_w, min_power_w, avg_voltage_v, sample_count)
  select r.device_id, date_trunc('minute', r.ts),
         avg(r.power_w), max(r.power_w), min(r.power_w), avg(r.voltage_v), count(*)
  from public.readings r
  where r.ts >= v_from
  group by r.device_id, date_trunc('minute', r.ts)
  on conflict (device_id, minute_start) do update set
    avg_power_w   = excluded.avg_power_w,
    max_power_w   = excluded.max_power_w,
    min_power_w   = excluded.min_power_w,
    avg_voltage_v = excluded.avg_voltage_v,
    sample_count  = excluded.sample_count;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------- Compact history for the worker: one integer-watt array, nulls for gaps ----------
create or replace function public.worker_power(p_device uuid, p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
           'start',  p_from,
           'values', coalesce(jsonb_agg(round(m.avg_power_w)::int order by g.t), '[]'::jsonb))
  from generate_series(p_from, p_to - interval '1 minute', interval '1 minute') as g(t)
  left join public.readings_minute m
         on m.device_id = p_device and m.minute_start = g.t;
$$;

revoke execute on function public.rollup_minutes(int) from public, anon, authenticated;
revoke execute on function public.worker_power(uuid, timestamptz, timestamptz) from public, anon, authenticated;
grant  execute on function public.worker_power(uuid, timestamptz, timestamptz) to service_role;

-- ---------- Scheduled jobs ----------
select cron.schedule('wattwise-minutes', '*/5 * * * *', $$ select public.rollup_minutes(240) $$);
select cron.schedule('wattwise-minutes-cleanup', '45 21 * * *',
  $$ delete from public.readings_minute where minute_start < now() - interval '90 days' $$);