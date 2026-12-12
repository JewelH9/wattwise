import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { marginalRate, rupees } from "../lib/format";

const LEARNING_DAYS = 21;

export default function Insights({ deviceId, tariff, cycleKwh }) {
  const [row, setRow] = useState(null);
  const [firstHour, setFirstHour] = useState(null);

  useEffect(() => {
    let alive = true;
    async function load() {
      const [ins, first] = await Promise.all([
        supabase
          .from("device_insights")
          .select("*")
          .eq("device_id", deviceId)
          .maybeSingle(),
        supabase
          .from("readings_hourly")
          .select("hour_start")
          .eq("device_id", deviceId)
          .order("hour_start", { ascending: true })
          .limit(1),
      ]);
      if (!alive) return;
      setRow(ins.data);
      setFirstHour(first.data?.[0]?.hour_start ?? null);
    }
    load();
    const timer = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [deviceId]);

  if (!row && !firstHour) return null;

  const needed = row?.learning_days_needed ?? LEARNING_DAYS;
  const elapsedDays = firstHour
    ? (Date.now() - new Date(firstHour).getTime()) / 86_400_000
    : 0;
  const collected = Math.min(row ? row.days_of_data : elapsedDays, needed);
  const learning = !row || row.detector === "learning";
  const remaining = Math.max(0, Math.ceil(needed - collected));
  const eta = new Date(Date.now() + remaining * 86_400_000).toLocaleDateString(
    [],
    { day: "numeric", month: "short" },
  );

  const monthlyKwh =
    row?.always_on_w != null ? (row.always_on_w * 24 * 30) / 1000 : null;
  const monthlyCost =
    monthlyKwh != null && tariff
      ? monthlyKwh * marginalRate(cycleKwh ?? 0, tariff.slabs)
      : null;

  return (
    <section className="insights">
      {learning ? (
        <div className="learning">
          <strong>The AI is learning your home</strong>
          <div className="budget-track">
            <div
              className="budget-fill"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={needed}
              aria-valuenow={Math.floor(collected)}
              style={{ width: `${(collected / needed) * 100}%` }}
            />
          </div>
          <p className="soft">
            {Math.floor(collected)} of {needed} days collected. Unusual-use
            alerts start after day {needed}
            (around {eta}). Already working: live usage, bill prediction and
            voltage alerts.
          </p>
        </div>
      ) : (
        <p className="soft">
          AI anomaly detection is on. It learned from{" "}
          {Math.floor(row.days_of_data)} days of your usage and keeps checking
          for anything unusual.
        </p>
      )}

      {row?.always_on_w != null && (
        <div className="insight">
          <span className="insight-num">{Math.round(row.always_on_w)} W</span>
          <div>
            <strong>Always-on load</strong>
            <p className="soft">
              The lowest power your home has used for a full hour: about{" "}
              {monthlyKwh.toFixed(0)} kWh a month
              {monthlyCost != null ? `, roughly ${rupees(monthlyCost)}` : ""}.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
