import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { marginalRate, rupees } from "../lib/format";

export default function Insights({ deviceId, tariff, cycleKwh }) {
  const [row, setRow] = useState(null);

  useEffect(() => {
    let alive = true;
    async function load() {
      const { data } = await supabase
        .from("device_insights")
        .select("*")
        .eq("device_id", deviceId)
        .maybeSingle();
      if (alive) setRow(data);
    }
    load();
    const timer = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [deviceId]);

  if (!row) return null;

  const learning = row.detector === "learning";
  const day = Math.min(Math.floor(row.days_of_data), row.learning_days_needed);
  const monthlyKwh =
    row.always_on_w != null ? (row.always_on_w * 24 * 30) / 1000 : null;
  const monthlyCost =
    monthlyKwh != null && tariff
      ? monthlyKwh * marginalRate(cycleKwh ?? 0, tariff.slabs)
      : null;

  return (
    <section className="insights">
      {learning && (
        <p className="soft">
          Learning your home’s normal patterns: {day} of{" "}
          {row.learning_days_needed} days. Unusual-use alerts start after that.
        </p>
      )}
      {row.always_on_w != null && (
        <div className="insight">
          <span className="insight-num">{Math.round(row.always_on_w)} W</span>
          <div>
            <strong>Always-on load</strong>
            <p className="soft">
              What your home uses even when it seems idle: about{" "}
              {monthlyKwh.toFixed(0)} kWh a month
              {monthlyCost != null ? `, roughly ${rupees(monthlyCost)}` : ""}.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
