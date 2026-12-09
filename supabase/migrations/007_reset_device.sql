create or replace function public.reset_device_data(p_device uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_readings int;
  v_alerts   int;
begin
  if auth.uid() is null or not exists (
       select 1 from public.devices dv where dv.id = p_device and dv.user_id = auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  delete from public.readings         where device_id = p_device;
  get diagnostics v_readings = row_count;
  delete from public.readings_minute  where device_id = p_device;
  delete from public.readings_hourly  where device_id = p_device;
  delete from public.baselines        where device_id = p_device;
  delete from public.bill_predictions where device_id = p_device;
  delete from public.appliance_events where device_id = p_device;
  delete from public.device_insights  where device_id = p_device;
  delete from public.alerts           where device_id = p_device;
  get diagnostics v_alerts = row_count;

  return jsonb_build_object('readings_deleted', v_readings, 'alerts_deleted', v_alerts);
end;
$$;

revoke execute on function public.reset_device_data(uuid) from public, anon;
grant  execute on function public.reset_device_data(uuid) to authenticated;