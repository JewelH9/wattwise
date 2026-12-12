-- =====================================================
-- WattWise: 009_auto_forecast.sql
-- The database refreshes bill forecasts and the always-on load by itself (pg_cron, every 15 min).
-- =====================================================

-- Tariff maths: slabs look like [{"upto_units":100,"rate":3},{"upto_units":null,"rate":7}]
create or replace function public.bill_for(p_units double precision, p_slabs jsonb, p_fixed numeric)
returns numeric
language plpgsql
immutable
set search_path = public
as $$
declare
  s       jsonb;
  v_prev  double precision := 0;
  v_cap   double precision;
  v_total double precision := 0;
begin
  for s in select e.value from jsonb_array_elements(coalesce(p_slabs, '[]'::jsonb)) as e(value) loop
    v_cap := case when s->>'upto_units' is null then 'Infinity'::double precision
                  else (s->>'upto_units')::double precision end;
    v_total := v_total + greatest(0, least(p_units, v_cap) - v_prev) * (s->>'rate')::double precision;
    exit when p_units <= v_cap;
    v_prev := v_cap;
  end loop;
  return round((v_total + coalesce(p_fixed, 0))::numeric, 2);
end;
$$;

create or replace function public.refresh_forecasts()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  d           record;
  v_tz        text;
  v_bday      int;
  v_slabs     jsonb;
  v_fixed     numeric;
  v_local_now timestamp;
  v_today     date;
  v_cycle_loc timestamp;
  v_cycle_start timestamptz;
  v_cycle_end date;
  v_total_min bigint;
  v_n         int;
  v_mean      double precision;
  v_sd        double precision;
  v_so_far    double precision;
  v_today_used double precision;
  v_rem_today double precision;
  v_frac      double precision;
  v_n_future  int;
  v_units     double precision;
  v_future    double precision;
  v_sigma     double precision;
  v_low       double precision;
  v_high      double precision;
  v_always    double precision;
  v_inserted  int := 0;
begin
  for d in select id, user_id from public.devices where user_id is not null loop

    select timezone, billing_day, slabs, fixed_charge
      into v_tz, v_bday, v_slabs, v_fixed
      from public.tariffs where user_id = d.user_id;
    v_tz   := coalesce(v_tz, 'Asia/Kolkata');
    v_bday := coalesce(v_bday, 1);

    v_local_now := now() at time zone v_tz;
    v_today     := v_local_now::date;
    v_cycle_loc := date_trunc('month', v_local_now) + make_interval(days => v_bday - 1);
    if v_cycle_loc > v_local_now then
      v_cycle_loc := date_trunc('month', v_local_now - interval '1 month') + make_interval(days => v_bday - 1);
    end if;
    v_cycle_start := v_cycle_loc at time zone v_tz;
    v_cycle_end   := (v_cycle_loc + interval '1 month')::date;

    select count(*) into v_total_min
      from public.readings_minute m
     where m.device_id = d.id and m.minute_start >= now() - interval '35 days';
    if v_total_min < 60 then
      continue;                                   -- almost no data yet
    end if;

    -- Typical daily energy: each day with 6+ hours of data, scaled up to a full day at its own average power.
    -- Prefer finished days; fall back to today's partial day; last resort: the overall average.
    select count(*), avg(x.scaled), stddev_samp(x.scaled)
      into v_n, v_mean, v_sd
      from (
        select (m.minute_start at time zone v_tz)::date as day,
               sum(m.avg_power_w::double precision) / 60000.0 * 1440.0 / count(*) as scaled
          from public.readings_minute m
         where m.device_id = d.id and m.minute_start >= now() - interval '35 days'
         group by 1
        having count(*) >= 360
      ) x
     where x.day < v_today and x.day >= v_today - 28;

    if v_n = 0 then
      select count(*), avg(x.scaled), stddev_samp(x.scaled)
        into v_n, v_mean, v_sd
        from (
          select sum(m.avg_power_w::double precision) / 60000.0 * 1440.0 / count(*) as scaled
            from public.readings_minute m
           where m.device_id = d.id
             and (m.minute_start at time zone v_tz)::date = v_today
          having count(*) >= 360
        ) x;
    end if;

    if v_n = 0 then
      select 1, sum(m.avg_power_w::double precision) / count(*) * 24.0 / 1000.0, null
        into v_n, v_mean, v_sd
        from public.readings_minute m
       where m.device_id = d.id and m.minute_start >= now() - interval '35 days';
    end if;

    -- Always-on load: the median of each day's lowest hourly average.
    select percentile_cont(0.5) within group (order by q.low) into v_always
      from (
        select min(h.avg_power_w::double precision) as low
          from public.readings_hourly h
         where h.device_id = d.id and h.hour_start >= now() - interval '10 days'
           and h.sample_count >= 100 and (h.hour_start at time zone v_tz)::date < v_today
         group by (h.hour_start at time zone v_tz)::date
        having count(*) >= 6
      ) q;
    if v_always is null then
      select percentile_cont(0.5) within group (order by q.low) into v_always
        from (
          select min(h.avg_power_w::double precision) as low
            from public.readings_hourly h
           where h.device_id = d.id and h.hour_start >= now() - interval '10 days'
             and h.sample_count >= 100
           group by (h.hour_start at time zone v_tz)::date
          having count(*) >= 6
        ) q;
    end if;

    insert into public.device_insights (device_id, days_of_data, always_on_w, updated_at)
    values (d.id, round((v_total_min / 1440.0)::numeric, 1), round(v_always::numeric, 1), now())
    on conflict (device_id) do update set
      days_of_data = excluded.days_of_data,
      always_on_w  = excluded.always_on_w,
      updated_at   = now();

    if v_total_min < 360 or v_mean is null then
      continue;                                   -- the forecast needs about 6 hours of data
    end if;

    -- Units this billing cycle so far, and today so far
    select coalesce(sum(m.avg_power_w::double precision), 0) / 60000.0 into v_so_far
      from public.readings_minute m
     where m.device_id = d.id and m.minute_start >= v_cycle_start;
    select coalesce(sum(m.avg_power_w::double precision), 0) / 60000.0 into v_today_used
      from public.readings_minute m
     where m.device_id = d.id and m.minute_start >= (v_today::timestamp at time zone v_tz);

    v_n_future := greatest(v_cycle_end - v_today - 1, 0);
    v_rem_today := greatest(0, v_mean - v_today_used);
    v_frac := case when v_mean > 0 then v_rem_today / v_mean else 0 end;
    v_units := v_so_far + v_rem_today + v_n_future * v_mean;

    -- Uncertainty: day-to-day variation, plus our doubt about the typical level itself.
    -- The second part shrinks only as more days are seen, so early forecasts get a wide range.
    v_sd := greatest(coalesce(v_sd, 0), (case when v_n < 3 then 0.25 else 0.12 end) * v_mean);
    v_future := v_n_future + v_frac;
    v_sigma := sqrt(v_future * v_sd ^ 2 + (v_future * v_sd / sqrt(v_n::double precision)) ^ 2);
    v_low  := greatest(v_so_far, v_units - 1.2816 * v_sigma);      -- about an 80% range
    v_high := v_units + 1.2816 * v_sigma;

    if not exists (select 1 from public.bill_predictions p
                    where p.device_id = d.id and p.generated_at > now() - interval '55 minutes') then
      insert into public.bill_predictions
        (device_id, units_so_far, units_forecast, units_low, units_high,
         amount_forecast, amount_low, amount_high, days_of_data, cycle_start, model_version)
      values
        (d.id, round(v_so_far::numeric, 3), round(v_units::numeric, 3), round(v_low::numeric, 3),
         round(v_high::numeric, 3), public.bill_for(v_units, v_slabs, v_fixed),
         public.bill_for(v_low, v_slabs, v_fixed), public.bill_for(v_high, v_slabs, v_fixed),
         greatest(v_n, 1), v_cycle_start, 'sql-run-rate-v1');
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  delete from public.bill_predictions where generated_at < now() - interval '60 days';
  return v_inserted;
end;
$$;

revoke execute on function public.bill_for(double precision, jsonb, numeric) from public, anon, authenticated;
revoke execute on function public.refresh_forecasts() from public, anon, authenticated;

select cron.schedule('wattwise-forecast', '*/15 * * * *', $$ select public.refresh_forecasts() $$);
