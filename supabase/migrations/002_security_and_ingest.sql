-- =====================================================
-- WattWise: 002_security_and_ingest.sql
-- =====================================================

-- ---------- LAYER 1: table privileges (coarse) ----------
-- Supabase gives anon/authenticated broad default rights on public tables.
-- Strip them back, then grant only what is needed.
revoke all on all tables in schema public from anon;
revoke insert, update, delete on all tables in schema public from authenticated;

-- Users may edit ONLY these columns (column-level grants)
grant update (full_name)                    on public.profiles to authenticated;
grant update (name)                         on public.devices  to authenticated;
grant update (is_read)                      on public.alerts   to authenticated;
grant update (utility_name, slabs, fixed_charge, monthly_budget,
              billing_day, co2_kg_per_kwh)  on public.tariffs  to authenticated;

-- ---------- LAYER 2: Row Level Security policies (fine-grained) ----------
-- (select auth.uid()) is evaluated once per query instead of once per row.

create policy "profiles: read own" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "devices: read own" on public.devices
  for select to authenticated using (user_id = (select auth.uid()));
create policy "devices: update own" on public.devices
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "readings: read own devices" on public.readings
  for select to authenticated
  using (device_id in (select id from public.devices where user_id = (select auth.uid())));

create policy "hourly: read own devices" on public.readings_hourly
  for select to authenticated
  using (device_id in (select id from public.devices where user_id = (select auth.uid())));

create policy "predictions: read own devices" on public.bill_predictions
  for select to authenticated
  using (device_id in (select id from public.devices where user_id = (select auth.uid())));

create policy "appliance events: read own devices" on public.appliance_events
  for select to authenticated
  using (device_id in (select id from public.devices where user_id = (select auth.uid())));

create policy "alerts: read own" on public.alerts
  for select to authenticated using (user_id = (select auth.uid()));
create policy "alerts: update own" on public.alerts
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "tariffs: read own" on public.tariffs
  for select to authenticated using (user_id = (select auth.uid()));
create policy "tariffs: update own" on public.tariffs
  for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- baselines: deliberately NO policy. Only the AI worker (service key) touches them.

-- ---------- Helper: raise an alert with anti-spam cooldown ----------
create or replace function public._raise_alert(
  p_device   uuid,
  p_user     uuid,
  p_type     alert_type,
  p_severity alert_severity,
  p_message  text,
  p_observed real,
  p_min      real,
  p_max      real,
  p_cooldown interval default interval '10 minutes'
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.alerts
              where device_id = p_device and type = p_type
                and created_at > now() - p_cooldown) then
    return;                                   -- same alert recently, stay quiet
  end if;
  insert into public.alerts (device_id, user_id, type, severity, message,
                             observed_value, expected_min, expected_max)
  values (p_device, p_user, p_type, p_severity, p_message, p_observed, p_min, p_max);
end;
$$;

-- ---------- The ingest function (the ESP32's only door) ----------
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
  insert into public.readings (device_id, ts, voltage_v, current_a, power_w, energy_kwh)
  select p_device_id, x.ts, x.v, x.i, x.p, x.e
  from (
    select (r->>'ts')::timestamptz as ts,
           (r->>'v')::real as v, (r->>'i')::real as i,
           (r->>'p')::real as p, (r->>'e')::real as e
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
  --    (not when the device is flushing an old offline backlog)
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

-- ---------- Claim a device (logged-in users) ----------
create or replace function public.claim_device(p_pairing_code text, p_name text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  update public.devices
     set user_id = v_uid,
         status  = 'active',
         name    = coalesce(nullif(trim(p_name), ''), name)
   where pairing_code = upper(trim(p_pairing_code))
     and user_id is null
  returning id into v_id;

  if v_id is null then
    raise exception 'invalid or already claimed pairing code' using errcode = 'P0002';
  end if;
  return v_id;
end;
$$;

-- ---------- Provision a device (admin only: you, in the SQL editor) ----------
create or replace function public.provision_device(p_name text default 'My WattWise')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_key  text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_code text := 'WW-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4))
                 || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 4));
  v_id   uuid;
begin
  insert into public.devices (name, pairing_code, key_hash)
  values (p_name, v_code,
          encode(sha256(convert_to(v_key, 'UTF8')), 'hex'))
  returning id into v_id;

  -- the raw key is returned ONCE and never stored
  return jsonb_build_object('device_id', v_id, 'device_key', v_key, 'pairing_code', v_code);
end;
$$;

-- ---------- Function permissions (who may call what) ----------
revoke execute on function public.ingest_readings(uuid, text, jsonb) from public, authenticated;
grant  execute on function public.ingest_readings(uuid, text, jsonb) to anon;

revoke execute on function public.claim_device(text, text) from public, anon;
grant  execute on function public.claim_device(text, text) to authenticated;

revoke execute on function public.provision_device(text) from public, anon, authenticated;
revoke execute on function public._raise_alert(uuid, uuid, alert_type, alert_severity, text, real, real, real, interval)
  from public, anon, authenticated;

-- ---------- Live updates to the app (Realtime respects RLS) ----------
alter publication supabase_realtime add table public.readings, public.alerts;