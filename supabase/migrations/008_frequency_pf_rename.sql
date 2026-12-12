-- =====================================================
-- WattWise: 008_frequency_pf_rename.sql
-- Stores grid frequency and power factor, and limits device names to 1-40 characters.
-- =====================================================

alter table public.readings
  add column if not exists frequency_hz  real,
  add column if not exists power_factor  real;

alter table public.devices
  add constraint devices_name_length check (char_length(trim(name)) between 1 and 40);

-- Same function as before, now accepting optional "f" (Hz) and "pf" readings.
-- Out-of-range or missing values are stored as NULL instead of failing the whole batch.
create or replace function public.ingest_readings(
  p_device_id  uuid,
  p_device_key text,
  p_readings   jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device   public.devices%rowtype;
  v_received int;
  v_inserted int;
  v_last     public.readings%rowtype;
begin
  -- 1. Authenticate the device (same error for unknown id and wrong key)
  select * into v_device from public.devices where id = p_device_id;
  if not found
     or v_device.key_hash <> encode(sha256(convert_to(coalesce(p_device_key, ''), 'UTF8')), 'hex') then
    raise exception 'unauthorized' using errcode = '28000';
  end if;

  -- 2. Validate payload shape and size
  if p_readings is null or jsonb_typeof(p_readings) <> 'array' then
    raise exception 'readings must be a JSON array' using errcode = '22023';
  end if;
  v_received := jsonb_array_length(p_readings);
  if v_received = 0 or v_received > 100 then
    raise exception 'batch must contain 1 to 100 readings' using errcode = '22023';
  end if;

  -- 3. Insert valid, new readings. Bad values are skipped, duplicates ignored.
  insert into public.readings
    (device_id, ts, voltage_v, current_a, power_w, energy_kwh, frequency_hz, power_factor)
  select p_device_id, x.ts, x.v, x.i, x.p, x.e,
         case when x.f  between 40 and 70 then x.f end,
         case when x.pf > 0 and x.pf <= 1 then x.pf end
  from (
    select (r->>'ts')::timestamptz as ts,
           (r->>'v')::real as v, (r->>'i')::real as i,
           (r->>'p')::real as p, (r->>'e')::real as e,
           (r->>'f')::real as f, (r->>'pf')::real as pf
    from jsonb_array_elements(p_readings) as r
  ) x
  where x.ts between now() - interval '7 days' and now() + interval '5 minutes'
    and x.v between 0 and 500
    and x.i >= 0 and x.p >= 0 and x.e >= 0
  on conflict (device_id, ts) do nothing;
  get diagnostics v_inserted = row_count;

  -- 4. Heartbeat
  update public.devices
     set last_seen = now(),
         status = case when user_id is null then 'unclaimed'::device_status
                       else 'active'::device_status end
   where id = p_device_id;

  -- 5. Tier-1 checks: only for claimed devices and only on LIVE data
  if v_device.user_id is not null then
    select * into v_last from public.readings
     where device_id = p_device_id order by ts desc limit 1;

    if found and v_last.ts > now() - interval '2 minutes' then
      if v_last.voltage_v < 200 then
        perform public._raise_alert(p_device_id, v_device.user_id, 'voltage_sag', 'warning',
          format('Voltage sag: %s V (normal range 200-250 V)', round(v_last.voltage_v::numeric, 1)),
          v_last.voltage_v, 200, 250);
      elsif v_last.voltage_v > 250 then
        perform public._raise_alert(p_device_id, v_device.user_id, 'voltage_spike', 'critical',
          format('Voltage spike: %s V (normal range 200-250 V)', round(v_last.voltage_v::numeric, 1)),
          v_last.voltage_v, 200, 250);
      end if;
    end if;
  end if;

  return jsonb_build_object('received', v_received, 'inserted', v_inserted);
end;
$$;
