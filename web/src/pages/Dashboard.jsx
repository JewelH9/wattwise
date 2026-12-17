import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useDevices } from "../devices/DeviceContext";
import Register from "../components/Register";
import { billFor, rupees, ago, fmtDay, powerFactor } from "../lib/format";
import Forecast from "../components/Forecast";
import Insights from "../components/Insights";

const ONLINE_MS = 60_000;

export default function Dashboard() {
  const { devices, device, selectDevice, error: deviceError } = useDevices();
  const deviceId = device?.id;

  const [latest, setLatest] = useState(null);
  const [summary, setSummary] = useState(null);
  const [tariff, setTariff] = useState(null);
  const [alert, setAlert] = useState(null);
  const [lastEventAt, setLastEventAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState("");

  useEffect(() => {
    // clock for "x s ago"
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    // tariff (loaded once)
    supabase
      .from("tariffs")
      .select("*")
      .maybeSingle()
      .then(({ data }) => setTariff(data));
  }, []);

  // Everything except live updates is fetched here, and refreshed every 30 s as a safety net
  const refresh = useCallback(async () => {
    if (!deviceId) return;
    const [r, s, a] = await Promise.all([
      supabase
        .from("readings")
        .select("ts, voltage_v, current_a, power_w, frequency_hz, power_factor")
        .eq("device_id", deviceId)
        .order("ts", { ascending: false })
        .limit(1),
      supabase.rpc("usage_summary", { p_device: deviceId }),
      supabase
        .from("alerts")
        .select("id, message, created_at")
        .eq("is_read", false)
        .order("created_at", { ascending: false })
        .limit(1),
    ]);
    if (s.error) setError(s.error.message);
    else {
      setSummary(s.data);
      setError("");
    }
    if (r.data?.[0]) {
      setLatest((cur) =>
        !cur || new Date(r.data[0].ts) > new Date(cur.ts) ? r.data[0] : cur,
      );
    }
    setAlert(a.data?.[0] ?? null);
  }, [deviceId]);

  useEffect(() => {
    setLatest(null);
    setSummary(null);
    refresh();
    const timer = setInterval(refresh, 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  // Live readings pushed over WebSocket (Realtime respects RLS)
  useEffect(() => {
    if (!deviceId) return;
    const channel = supabase
      .channel(`readings-${deviceId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "readings",
          filter: `device_id=eq.${deviceId}`,
        },
        ({ new: row }) => {
          setLastEventAt(Date.now());
          setLatest((cur) =>
            !cur || new Date(row.ts) > new Date(cur.ts) ? row : cur,
          );
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [deviceId]);

  if (devices === null) return <p className="lead">Loading…</p>;

  if (!device) {
    return (
      <>
        <h1>Dashboard</h1>
        {deviceError && (
          <p className="msg msg-error" role="alert">
            {deviceError}
          </p>
        )}
        <p className="lead">
          No devices yet. <Link to="/link">Add your first device</Link> to start
          seeing your usage. New here? Read the{" "}
          <Link to="/guide">setup guide</Link>.
        </p>
      </>
    );
  }

  const seenAt = Math.max(
    lastEventAt,
    device.last_seen ? new Date(device.last_seen).getTime() : 0,
    latest ? new Date(latest.ts).getTime() : 0,
  );
  const online = now - seenAt < ONLINE_MS;
  const pf = powerFactor(latest);

  const cycleKwh = summary?.cycle_kwh;
  const fixedCharge = tariff ? Number(tariff.fixed_charge || 0) : 0;
  const energyCharge =
    tariff && summary ? billFor(cycleKwh, tariff.slabs, 0) : null; // units only
  const bill = energyCharge != null ? energyCharge + fixedCharge : null; // full bill, used by the budget bar
  const budget = tariff?.monthly_budget ? Number(tariff.monthly_budget) : null;
  const pct =
    bill != null && budget ? Math.min(100, (bill / budget) * 100) : null;
  const co2 =
    tariff && summary ? cycleKwh * Number(tariff.co2_kg_per_kwh) : null;
  const since = summary ? ` since ${fmtDay(summary.cycle_start)}` : "";

  return (
    <>
      <header className="dash-head">
        <div>
          <h1>{device.name}</h1>
          <span className={`status ${online ? "online" : ""}`}>
            {online ? "Online" : "Offline"}
          </span>
          <div className="soft">
            Last reading {ago(new Date(seenAt).toISOString(), now)}
          </div>
        </div>
        {devices.length > 1 && (
          <select
            className="select"
            aria-label="Device"
            value={device.id}
            onChange={(e) => selectDevice(e.target.value)}
          >
            {devices.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        )}
      </header>

      {error && (
        <p className="msg msg-error" role="alert">
          {error}
        </p>
      )}
      {alert && (
        <Link className="banner" to="/alerts">
          {alert.message}
        </Link>
      )}

      <Register
        value={cycleKwh}
        label={`Units used this billing cycle${since}`}
      />

      <section className="live" aria-label="Live readings">
        <div>
          <span className="big">
            {latest ? Math.round(latest.power_w) : "–"}
          </span>
          <span className="unit">W</span>
          <p className="soft">Power right now</p>
        </div>
        <dl className="facts">
          <div>
            <dt>Voltage</dt>
            <dd>{latest ? latest.voltage_v.toFixed(1) : "–"} V</dd>
          </div>
          <div>
            <dt>Current</dt>
            <dd>{latest ? latest.current_a.toFixed(2) : "–"} A</dd>
          </div>
          <div>
            <dt>Used today</dt>
            <dd>{summary ? summary.today_kwh.toFixed(2) : "–"} kWh</dd>
          </div>
          <div>
            <dt>Bill so far</dt>
            <dd>
              {energyCharge != null ? rupees(energyCharge) : "–"}
              {fixedCharge > 0 && (
                <span className="fixed-note">
                  + {rupees(fixedCharge)} fixed charge
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt>CO₂ this cycle</dt>
            <dd>{co2 != null ? co2.toFixed(1) : "–"} kg</dd>
          </div>
          <div>
            <dt>Frequency</dt>
            <dd>
              {latest?.frequency_hz != null
                ? `${latest.frequency_hz.toFixed(1)} Hz`
                : "–"}
            </dd>
          </div>
          <div>
            <dt>Power factor</dt>
            <dd>{pf != null ? pf.toFixed(2) : "–"}</dd>
          </div>
        </dl>
      </section>

      {pct != null && (
        <section className="budget" aria-label="Monthly budget">
          <div className="budget-track">
            <div
              className={`budget-fill ${pct >= 100 ? "over" : ""}`}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(pct)}
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="soft">
            {rupees(bill)} of your {rupees(budget)} monthly budget (
            {Math.round(pct)}%)
          </p>
        </section>
      )}
      {!budget && tariff && (
        <p className="soft">
          Set a monthly budget in <Link to="/settings">Settings</Link> to track
          it here.
        </p>
      )}
      <Forecast deviceId={device.id} budget={budget} />
      <Insights deviceId={device.id} tariff={tariff} cycleKwh={cycleKwh} />
    </>
  );
}
