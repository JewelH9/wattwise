-- =====================================================
-- WattWise: 004_rollup_usage_history.sql
-- =====================================================

-- Each user's timezone: "today" and hourly buckets must follow local time
alter table public.tariffs add column if not exists timezone text not null default 'Asia/Kolkata';
grant update (timezone) on public.tariffs to authenticated;

-- ---------- Hourly roll-up (idempotent: safe to re-run any time) ----------
-- Energy = power x time. Each sample counts until the next sample, capped at 120 s,
-- so offline gaps don't invent usage and sampling density doesn't matter.
create or replace function public.rollup_hourly(p_hours int default 48)
returns int
language plpgsql
set search_path = public
as $$
declare
  v_from  timestamptz := date_trunc('hour', now() - make_interval(hours => p_hours));
  v_count int;
begin
  insert into public.readings_hourly
    (device_id, hour_start, avg_power_w, max_power_w, min_power_w, avg_voltage_v, energy_kwh, sample_count)
  select b.device_id, b.hour_start,
         avg(b.power_w), max(b.power_w), min(b.power_w), avg(b.voltage_v),
         sum(b.power_w::double precision * b.dt) / 3600000.0,
         count(*)
  from (
    select s.device_id, s.power_w, s.voltage_v, s.dt,
           date_trunc('hour', s.ts at time zone coalesce(t.timezone, 'Asia/Kolkata'))
             at time zone coalesce(t.timezone, 'Asia/Kolkata') as hour_start
    from (
      select r.device_id, r.ts, r.power_w, r.voltage_v,
             coalesce(least(extract(epoch from
               (lead(r.ts) over (partition by r.device_id order by r.ts) - r.ts)), 120), 10)::double precision as dt
      from public.readings r
      where r.ts >= v_from - interval '1 hour'     -- read one extra hour so edge buckets are complete
    ) s
    join public.devices d on d.id = s.device_id
    left join public.tariffs t on t.user_id = d.user_id
  ) b
  where b.hour_start >= v_from
  group by b.device_id, b.hour_start
  on conflict (device_id, hour_start) do update set
    avg_power_w   = excluded.avg_power_w,
    max_power_w   = excluded.max_power_w,
    min_power_w   = excluded.min_power_w,
    avg_voltage_v = excluded.avg_voltage_v,
    energy_kwh    = excluded.energy_kwh,
    sample_count  = excluded.sample_count;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------- Usage summary for the dashboard ----------
create or replace function public.usage_summary(p_device uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user        uuid := auth.uid();
  v_tz          text;
  v_bday        int;
  v_local_now   timestamp;
  v_today_start timestamptz;
  v_cycle_local timestamp;
  v_cycle_start timestamptz;
  v_today       double precision;
  v_before      double precision;
begin
  if v_user is null
     or not exists (select 1 from devices where id = p_device and user_id = v_user) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select timezone, billing_day into v_tz, v_bday from tariffs where user_id = v_user;
  v_tz   := coalesce(v_tz, 'Asia/Kolkata');
  v_bday := coalesce(v_bday, 1);

  v_local_now   := now() at time zone v_tz;
  v_today_start := date_trunc('day', v_local_now) at time zone v_tz;
  v_cycle_local := date_trunc('month', v_local_now) + make_interval(days => v_bday - 1);
  if v_cycle_local > v_local_now then
    v_cycle_local := date_trunc('month', v_local_now - interval '1 month') + make_interval(days => v_bday - 1);
  end if;
  v_cycle_start := v_cycle_local at time zone v_tz;

  -- today: integrate raw readings (fresh to the last few seconds)
  select coalesce(sum(s.power_w::double precision * s.dt) / 3600000.0, 0) into v_today
  from (
    select r.power_w,
           coalesce(least(extract(epoch from (lead(r.ts) over (order by r.ts) - r.ts)), 120), 10)::double precision as dt
    from readings r
    where r.device_id = p_device and r.ts >= v_today_start
  ) s;

  -- earlier days of this billing cycle: from the hourly table
  select coalesce(sum(energy_kwh), 0) into v_before
  from readings_hourly
  where device_id = p_device and hour_start >= v_cycle_start and hour_start < v_today_start;

  return jsonb_build_object(
    'today_kwh',   round(v_today::numeric, 3),
    'cycle_kwh',   round((v_before + v_today)::numeric, 3),
    'cycle_start', v_cycle_start,
    'today_start', v_today_start,
    'timezone',    v_tz);
end;
$$;

-- ---------- Chart data ----------
-- day   : last 24 h in 15-minute buckets (raw data)
-- week  : last 7 local days, one bucket per day (hourly table)
-- month : last 30 local days, one bucket per day
create or replace function public.history(p_device uuid, p_range text)
returns table (bucket_start timestamptz, avg_w double precision, peak_w double precision, kwh double precision)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user uuid := auth.uid();
  v_tz   text;
begin
  if v_user is null
     or not exists (select 1 from devices where id = p_device and user_id = v_user) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select timezone into v_tz from tariffs where user_id = v_user;
  v_tz := coalesce(v_tz, 'Asia/Kolkata');

  if p_range = 'day' then
    return query
      select to_timestamp(floor(extract(epoch from r.ts) / 900) * 900),
             avg(r.power_w)::double precision,
             max(r.power_w)::double precision,
             (avg(r.power_w) * 0.25 / 1000.0)::double precision
      from readings r
      where r.device_id = p_device and r.ts >= now() - interval '24 hours'
      group by 1
      order by 1;

  elsif p_range in ('week', 'month') then
    return query
      select date_trunc('day', h.hour_start at time zone v_tz) at time zone v_tz,
             avg(h.avg_power_w)::double precision,
             max(h.max_power_w)::double precision,
             sum(h.energy_kwh)::double precision
      from readings_hourly h
      where h.device_id = p_device
        and h.hour_start >= (date_trunc('day', now() at time zone v_tz)
                             - make_interval(days => case when p_range = 'week' then 6 else 29 end)) at time zone v_tz
      group by 1
      order by 1;

  else
    raise exception 'range must be day, week or month' using errcode = '22023';
  end if;
end;
$$;

-- ---------- Who may call what ----------
revoke execute on function public.rollup_hourly(int)      from public, anon, authenticated;
revoke execute on function public.usage_summary(uuid)     from public, anon;
revoke execute on function public.history(uuid, text)     from public, anon;
grant  execute on function public.usage_summary(uuid)     to authenticated;
grant  execute on function public.history(uuid, text)     to authenticated;

-- ---------- Scheduled jobs (pg_cron) ----------
create extension if not exists pg_cron;

select cron.schedule('wattwise-rollup', '*/10 * * * *',
  $$ select public.rollup_hourly(48) $$);

-- 21:30 UTC = 03:00 IST: final roll-up, then delete raw data older than 7 days
select cron.schedule('wattwise-cleanup', '30 21 * * *',
  $$ select public.rollup_hourly(24 * 8);
     delete from public.readings where ts < now() - interval '7 days'; $$);