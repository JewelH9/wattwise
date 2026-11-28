-- =====================================================
-- WattWise: 001_schema.sql
-- =====================================================

-- ---------- Enums ----------
create type device_status  as enum ('unclaimed', 'active', 'offline');
create type alert_type     as enum ('anomaly', 'voltage_spike', 'voltage_sag', 'idle_load', 'budget');
create type alert_severity as enum ('info', 'warning', 'critical');

-- ---------- Identity ----------
create table public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  full_name  text,
  created_at timestamptz not null default now()
);

create table public.devices (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid references public.profiles(id) on delete set null,
  name         text not null default 'My WattWise',
  pairing_code text not null unique,
  key_hash     text not null,                 -- hash of the device key, never the key itself
  status       device_status not null default 'unclaimed',
  last_seen    timestamptz,
  created_at   timestamptz not null default now()
);
create index devices_user_idx on public.devices (user_id);

-- ---------- Telemetry ----------
create table public.readings (
  id          bigint generated always as identity primary key,
  device_id   uuid not null references public.devices(id) on delete cascade,
  ts          timestamptz not null,                    -- device time (NTP)
  received_at timestamptz not null default now(),      -- server time
  voltage_v   real not null check (voltage_v  between 0 and 500),
  current_a   real not null check (current_a  >= 0),
  power_w     real not null check (power_w    >= 0),
  energy_kwh  real not null check (energy_kwh >= 0),
  constraint readings_device_ts_key unique (device_id, ts)   -- makes retries safe
);

create table public.readings_hourly (
  device_id     uuid not null references public.devices(id) on delete cascade,
  hour_start    timestamptz not null,
  avg_power_w   real not null,
  max_power_w   real not null,
  min_power_w   real not null,
  avg_voltage_v real not null,
  energy_kwh    real not null,
  sample_count  int  not null,
  primary key (device_id, hour_start)
);

-- ---------- Intelligence ----------
create table public.baselines (
  device_id    uuid not null references public.devices(id) on delete cascade,
  hour_of_week smallint not null check (hour_of_week between 0 and 167),
  median_w     real not null,
  mad_w        real not null,
  updated_at   timestamptz not null default now(),
  primary key (device_id, hour_of_week)
);

create table public.alerts (
  id             uuid primary key default gen_random_uuid(),
  device_id      uuid not null references public.devices(id) on delete cascade,
  user_id        uuid not null references public.profiles(id) on delete cascade,
  type           alert_type not null,
  severity       alert_severity not null default 'warning',
  message        text not null,
  observed_value real,
  expected_min   real,
  expected_max   real,
  is_read        boolean not null default false,
  created_at     timestamptz not null default now()
);
create index alerts_user_created_idx on public.alerts (user_id, created_at desc);
create index alerts_cooldown_idx     on public.alerts (device_id, type, created_at desc);

create table public.bill_predictions (
  id              bigint generated always as identity primary key,
  device_id       uuid not null references public.devices(id) on delete cascade,
  generated_at    timestamptz not null default now(),
  units_so_far    real not null,
  units_forecast  real not null,
  amount_forecast numeric(10,2) not null,
  model_version   text not null
);
create index bill_pred_device_idx on public.bill_predictions (device_id, generated_at desc);

create table public.appliance_events (       -- stretch goal, table ready for later
  id           bigint generated always as identity primary key,
  device_id    uuid not null references public.devices(id) on delete cascade,
  start_ts     timestamptz not null,
  end_ts       timestamptz,
  delta_power_w real not null,
  label        text,
  confidence   real
);

-- ---------- Settings ----------
create table public.tariffs (
  user_id        uuid primary key references public.profiles(id) on delete cascade,
  utility_name   text,
  -- PLACEHOLDER slabs. Replace with your real utility's rates in the app later.
  slabs          jsonb not null default
    '[{"upto_units":100,"rate":3.0},{"upto_units":200,"rate":5.0},{"upto_units":null,"rate":7.0}]',
  fixed_charge   numeric(10,2) not null default 0,
  monthly_budget numeric(10,2),
  billing_day    smallint not null default 1 check (billing_day between 1 and 28),
  co2_kg_per_kwh real not null default 0.7,    -- approximate; make user-editable
  updated_at     timestamptz not null default now()
);

-- ---------- Auto-create profile + tariff on signup ----------
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, new.raw_user_meta_data ->> 'full_name');

  insert into public.tariffs (user_id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Security: deny by default ----------
alter table public.profiles         enable row level security;
alter table public.devices          enable row level security;
alter table public.readings         enable row level security;
alter table public.readings_hourly  enable row level security;
alter table public.baselines        enable row level security;
alter table public.alerts           enable row level security;
alter table public.bill_predictions enable row level security;
alter table public.appliance_events enable row level security;
alter table public.tariffs          enable row level security;