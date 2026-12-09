create table public.device_members (
  device_id uuid not null references public.devices(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (device_id, user_id)
);
create index device_members_user_idx on public.device_members (user_id);
alter table public.device_members enable row level security;
revoke all on table public.device_members from anon, authenticated;

-- ---------- Wrong-code log (slows down guessing) ----------
create table public.claim_attempts (
  user_id      uuid not null,
  attempted_at timestamptz not null default now()
);
create index claim_attempts_idx on public.claim_attempts (user_id, attempted_at);
alter table public.claim_attempts enable row level security;
revoke all on table public.claim_attempts from anon, authenticated;

-- ---------- Access helpers ----------
create or replace function public.my_device_ids()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.devices where user_id = auth.uid()
  union
  select device_id from public.device_members where user_id = auth.uid();
$$;

create or replace function public.can_access_device(p_device uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_device in (select public.my_device_ids());
$$;

-- ---------- Policies: owner OR member ----------
drop policy if exists "devices: read own"                on public.devices;
drop policy if exists "readings: read own devices"       on public.readings;
drop policy if exists "hourly: read own devices"         on public.readings_hourly;
drop policy if exists "predictions: read own devices"    on public.bill_predictions;
drop policy if exists "appliance events: read own devices" on public.appliance_events;
drop policy if exists "alerts: read own"                 on public.alerts;
drop policy if exists "alerts: update own"               on public.alerts;
drop policy if exists "insights: read own devices"       on public.device_insights;

create policy "devices: read accessible" on public.devices
  for select to authenticated using (id in (select public.my_device_ids()));
create policy "readings: read accessible" on public.readings
  for select to authenticated using (device_id in (select public.my_device_ids()));
create policy "hourly: read accessible" on public.readings_hourly
  for select to authenticated using (device_id in (select public.my_device_ids()));
create policy "predictions: read accessible" on public.bill_predictions
  for select to authenticated using (device_id in (select public.my_device_ids()));
create policy "appliance events: read accessible" on public.appliance_events
  for select to authenticated using (device_id in (select public.my_device_ids()));
create policy "insights: read accessible" on public.device_insights
  for select to authenticated using (device_id in (select public.my_device_ids()));
create policy "alerts: read accessible" on public.alerts
  for select to authenticated using (device_id in (select public.my_device_ids()));
create policy "alerts: update accessible" on public.alerts
  for update to authenticated
  using (device_id in (select public.my_device_ids()))
  with check (device_id in (select public.my_device_ids()));

-- Hide the pairing code and key hash from everyone, including members
revoke select on public.devices from authenticated;
grant select (id, user_id, name, status, last_seen, created_at) on public.devices to authenticated;

-- ---------- Linking: the same code works for several accounts ----------
drop function if exists public.claim_device(text, text);

create function public.claim_device(p_pairing_code text, p_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_code    text := upper(trim(coalesce(p_pairing_code, '')));
  v_dev     public.devices%rowtype;
  v_members int;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  -- at most 10 wrong codes per 15 minutes per account
  delete from public.claim_attempts where attempted_at < now() - interval '1 day';
  if (select count(*) from public.claim_attempts
       where user_id = v_uid and attempted_at > now() - interval '15 minutes') >= 10 then
    return jsonb_build_object('ok', false, 'error', 'too_many_attempts');
  end if;

  select * into v_dev from public.devices where pairing_code = v_code;
  if not found then
    insert into public.claim_attempts (user_id) values (v_uid);
    return jsonb_build_object('ok', false, 'error', 'invalid_code');
  end if;

  -- the first person to use the code becomes the owner
  if v_dev.user_id is null then
    update public.devices
       set user_id = v_uid,
           status  = 'active',
           name    = coalesce(nullif(trim(p_name), ''), name)
     where id = v_dev.id and user_id is null;
    if found then
      return jsonb_build_object('ok', true, 'device_id', v_dev.id, 'role', 'owner');
    end if;
    select * into v_dev from public.devices where id = v_dev.id;   -- someone claimed it a moment ago
  end if;

  if v_dev.user_id = v_uid then
    return jsonb_build_object('ok', true, 'device_id', v_dev.id, 'role', 'owner');
  end if;

  if exists (select 1 from public.device_members where device_id = v_dev.id and user_id = v_uid) then
    return jsonb_build_object('ok', true, 'device_id', v_dev.id, 'role', 'member');
  end if;

  select count(*) into v_members from public.device_members where device_id = v_dev.id;
  if v_members >= 5 then
    return jsonb_build_object('ok', false, 'error', 'device_full');
  end if;

  insert into public.device_members (device_id, user_id) values (v_dev.id, v_uid)
  on conflict do nothing;
  return jsonb_build_object('ok', true, 'device_id', v_dev.id, 'role', 'member');
end;
$$;

-- ---------- Owner tools ----------
create function public.get_pairing_code(p_device uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  select dv.pairing_code into v_code
    from public.devices dv where dv.id = p_device and dv.user_id = auth.uid();
  if v_code is null then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return v_code;
end;
$$;

create function public.rotate_pairing_code(p_device uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hex  text := upper(replace(gen_random_uuid()::text, '-', ''));
  v_code text;
begin
  -- 48 random bits (the factory codes have 32)
  v_code := 'WW-' || substr(v_hex, 1, 4) || '-' || substr(v_hex, 5, 4) || '-' || substr(v_hex, 9, 4);
  update public.devices dv set pairing_code = v_code
   where dv.id = p_device and dv.user_id = auth.uid();
  if not found then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return v_code;
end;
$$;

create function public.list_device_members(p_device uuid)
returns table (member_id uuid, email text, member_role text, joined_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.devices dv where dv.id = p_device and dv.user_id = auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return query
    select d.user_id, u.email::text, 'owner'::text, d.created_at
      from public.devices d join auth.users u on u.id = d.user_id
     where d.id = p_device
    union all
    select m.user_id, u.email::text, 'member'::text, m.joined_at
      from public.device_members m join auth.users u on u.id = m.user_id
     where m.device_id = p_device
    order by 3, 4;
end;
$$;

create function public.remove_device_member(p_device uuid, p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_owner uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  select dv.user_id into v_owner from public.devices dv where dv.id = p_device;
  if not found then
    raise exception 'device not found' using errcode = 'P0002';
  end if;
  -- the owner can remove anyone; a member can only remove themselves (leave)
  if v_uid is distinct from v_owner and v_uid <> p_user then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  delete from public.device_members where device_id = p_device and user_id = p_user;
end;
$$;

-- ---------- Dashboard functions: let members in too ----------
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
  if v_user is null or not public.can_access_device(p_device) then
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

  select coalesce(sum(s.power_w::double precision * s.dt) / 3600000.0, 0) into v_today
  from (
    select r.power_w,
           coalesce(least(extract(epoch from (lead(r.ts) over (order by r.ts) - r.ts)), 120), 10)::double precision as dt
    from readings r
    where r.device_id = p_device and r.ts >= v_today_start
  ) s;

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
  if v_user is null or not public.can_access_device(p_device) then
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
revoke execute on function public.my_device_ids()                       from public, anon;
revoke execute on function public.can_access_device(uuid)               from public, anon;
revoke execute on function public.claim_device(text, text)              from public, anon;
revoke execute on function public.get_pairing_code(uuid)                from public, anon;
revoke execute on function public.rotate_pairing_code(uuid)             from public, anon;
revoke execute on function public.list_device_members(uuid)             from public, anon;
revoke execute on function public.remove_device_member(uuid, uuid)      from public, anon;
grant  execute on function public.my_device_ids()                       to authenticated;
grant  execute on function public.can_access_device(uuid)               to authenticated;
grant  execute on function public.claim_device(text, text)              to authenticated;
grant  execute on function public.get_pairing_code(uuid)                to authenticated;
grant  execute on function public.rotate_pairing_code(uuid)             to authenticated;
grant  execute on function public.list_device_members(uuid)             to authenticated;
grant  execute on function public.remove_device_member(uuid, uuid)      to authenticated;
