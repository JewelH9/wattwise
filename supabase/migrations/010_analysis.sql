-- =====================================================
-- WattWise: 010_analysis.sql
-- One call that returns everything the Analysis page needs.
-- Energy figures use the 1-minute history (up to 30 days); power-quality figures use the raw readings (last 7 days).
-- =====================================================
create or replace function public.analysis(p_device uuid, p_days int default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_user     uuid := auth.uid();
  v_tz       text;
  v_days     int  := least(greatest(coalesce(p_days, 7), 1), 30);
  v_to       timestamptz := date_trunc('minute', now());
  v_from     timestamptz;
  v_pfrom    timestamptz;
  v_mins     int;
  v_prev_mins int;
  v_kwh      double precision;
  v_prev_kwh double precision;
  v_avg_w    double precision;
  v_hour     jsonb;
  v_dow      jsonb;
  v_peak_w   double precision;
  v_peak_at  timestamptz;
  v_dem_w    double precision;
  v_dem_at   timestamptz;
  v_events   jsonb;
  v_q        jsonb;
  v_vmin_at  timestamptz;
  v_vmax_at  timestamptz;
begin
  if v_user is null or not public.can_access_device(p_device) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select timezone into v_tz from public.tariffs where user_id = v_user;
  v_tz    := coalesce(v_tz, 'Asia/Kolkata');
  v_from  := v_to - make_interval(days => v_days);
  v_pfrom := v_from - make_interval(days => v_days);

  -- ---- energy now and in the period before ----
  select count(*), coalesce(sum(m.avg_power_w::double precision), 0) / 60000.0,
         coalesce(avg(m.avg_power_w::double precision), 0)
    into v_mins, v_kwh, v_avg_w
    from public.readings_minute m
   where m.device_id = p_device and m.minute_start >= v_from and m.minute_start < v_to;

  select count(*), coalesce(sum(m.avg_power_w::double precision), 0) / 60000.0
    into v_prev_mins, v_prev_kwh
    from public.readings_minute m
   where m.device_id = p_device and m.minute_start >= v_pfrom and m.minute_start < v_from;

  -- ---- average power for each hour of the day (local time) ----
  select jsonb_agg(case when x.avg_w is null then null else round(x.avg_w::numeric, 0) end order by g.h)
    into v_hour
    from generate_series(0, 23) as g(h)
    left join (
      select extract(hour from (m.minute_start at time zone v_tz))::int as h,
             avg(m.avg_power_w::double precision) as avg_w
        from public.readings_minute m
       where m.device_id = p_device and m.minute_start >= v_from and m.minute_start < v_to
       group by 1
    ) x on x.h = g.h;

  -- ---- typical kWh per day for each day of the week (0 = Sunday) ----
  select jsonb_agg(case when x.k is null then null else round(x.k::numeric, 2) end order by g.d)
    into v_dow
    from generate_series(0, 6) as g(d)
    left join (
      select extract(dow from t.day)::int as d, avg(t.scaled) as k
        from (
          select (m.minute_start at time zone v_tz)::date as day,
                 sum(m.avg_power_w::double precision) / 60000.0 * 1440.0 / count(*) as scaled
            from public.readings_minute m
           where m.device_id = p_device and m.minute_start >= v_from and m.minute_start < v_to
           group by 1
          having count(*) >= 360
        ) t
       group by 1
    ) x on x.d = g.d;

  -- ---- peak power, and peak 15-minute demand (the standard way to define a peak) ----
  select m.max_power_w::double precision, m.minute_start into v_peak_w, v_peak_at
    from public.readings_minute m
   where m.device_id = p_device and m.minute_start >= v_from and m.minute_start < v_to
   order by m.max_power_w desc nulls last limit 1;

  select b.avg_w, b.t into v_dem_w, v_dem_at
    from (
      select to_timestamp(floor(extract(epoch from m.minute_start) / 900) * 900) as t,
             avg(m.avg_power_w::double precision) as avg_w
        from public.readings_minute m
       where m.device_id = p_device and m.minute_start >= v_from and m.minute_start < v_to
       group by 1
      having count(*) >= 10
    ) b
   order by b.avg_w desc limit 1;

  -- ---- biggest power events ----
  -- "Extra" power = power above the lowest level of the previous 3 hours (what was already on).
  -- Minutes with 300+ W extra are joined into one event if they are within 15 minutes of each other,
  -- so an air conditioner that cycles on and off shows up as one session.
  with mm as (
    select m.minute_start as t, m.avg_power_w::double precision as p,
           min(m.avg_power_w::double precision) over
             (order by m.minute_start rows between 180 preceding and current row) as base
      from public.readings_minute m
     where m.device_id = p_device
       and m.minute_start >= v_from - interval '3 hours' and m.minute_start < v_to
  ), act as (
    select t, p - base as ex from mm where t >= v_from and p - base >= 300
  ), flagged as (
    select t, ex,
           case when lag(t) over (order by t) is null
                  or t - lag(t) over (order by t) > interval '15 minutes' then 1 else 0 end as new_event,
           case when lag(t) over (order by t) is null
                  or t - lag(t) over (order by t) > interval '1 minute' then 1 else 0 end as new_pulse
      from act
  ), grp as (
    select t, ex, new_pulse, sum(new_event) over (order by t) as g from flagged
  ), ev as (
    select g, min(t) as start_t, max(t) as end_t, count(*) as active_min,
           sum(ex) / 60.0 as wh, avg(ex) as avg_ex, sum(new_pulse) as pulses
      from grp group by g
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'start', z.start_t, 'end', z.end_t + interval '1 minute', 'active_min', z.active_min,
           'wh', round(z.wh::numeric, 0), 'avg_w', round(z.avg_ex::numeric, 0), 'pulses', z.pulses)
         order by z.wh desc), '[]'::jsonb)
    into v_events
    from (select * from ev where active_min >= 3 and wh >= 50 order by wh desc limit 8) z;

  -- ---- power quality from raw readings (last 7 days) ----
  select jsonb_build_object(
           'samples',     count(*),
           'v_min',       min(r.voltage_v), 'v_avg', avg(r.voltage_v), 'v_max', max(r.voltage_v),
           'v_low_n',     count(*) filter (where r.voltage_v < 216.2),
           'v_high_n',    count(*) filter (where r.voltage_v > 243.8),
           'f_n',         count(r.frequency_hz),
           'f_min',       min(r.frequency_hz), 'f_avg', avg(r.frequency_hz), 'f_max', max(r.frequency_hz),
           'f_in_band_n', count(*) filter (where r.frequency_hz >= 49.9 and r.frequency_hz <= 50.05),
           'pf_load_n',   count(*) filter (where r.power_w >= 50 and r.current_a > 0),
           'pf_low_n',    count(*) filter (where r.power_w >= 50 and r.current_a > 0
                                             and r.power_w < 0.9 * r.voltage_v * r.current_a),
           'pf_sum_p',    coalesce(sum(r.power_w) filter (where r.power_w >= 20 and r.current_a > 0), 0),
           'pf_sum_s',    coalesce(sum(r.voltage_v * r.current_a) filter (where r.power_w >= 20 and r.current_a > 0), 0))
    into v_q
    from public.readings r
   where r.device_id = p_device and r.ts >= now() - interval '7 days';

  select r.ts into v_vmin_at from public.readings r
   where r.device_id = p_device and r.ts >= now() - interval '7 days' order by r.voltage_v asc limit 1;
  select r.ts into v_vmax_at from public.readings r
   where r.device_id = p_device and r.ts >= now() - interval '7 days' order by r.voltage_v desc limit 1;
  v_q := v_q || jsonb_build_object('v_min_at', v_vmin_at, 'v_max_at', v_vmax_at);

  return jsonb_build_object(
    'days', v_days, 'timezone', v_tz, 'from', v_from, 'to', v_to,
    'minutes', v_mins, 'prev_minutes', v_prev_mins,
    'kwh', round(v_kwh::numeric, 3), 'prev_kwh', round(v_prev_kwh::numeric, 3),
    'avg_w', round(v_avg_w::numeric, 1),
    'hour_profile', v_hour, 'dow_profile', v_dow,
    'peak_w', v_peak_w, 'peak_at', v_peak_at,
    'demand_w', round(v_dem_w::numeric, 1), 'demand_at', v_dem_at,
    'events', v_events, 'quality', v_q);
end;
$$;

revoke execute on function public.analysis(uuid, int) from public, anon;
grant  execute on function public.analysis(uuid, int) to authenticated;
