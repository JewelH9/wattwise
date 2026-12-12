import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { rupees, ago } from "../lib/format";

export default function Forecast({ deviceId, budget }) {
  const [row, setRow] = useState(undefined); // undefined = loading, null = no forecast yet

  useEffect(() => {
    let alive = true;
    async function load() {
      const { data } = await supabase
        .from("bill_predictions")
        .select("*")
        .eq("device_id", deviceId)
        .order("generated_at", { ascending: false })
        .limit(1);
      if (alive) setRow(data?.[0] ?? null);
    }
    load();
    const timer = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [deviceId]);

  if (row === undefined) return null;

  if (row === null) {
    return (
      <section className="forecast">
        <h2>Predicted bill</h2>
        <p className="soft">
          Your first estimate appears after about 6 hours of readings, and it
          gets sharper over the first weeks.
        </p>
      </section>
    );
  }

  const over = budget && row.amount_forecast > budget;
  return (
    <section className="forecast">
      <h2>Predicted bill this cycle</h2>
      <div className="forecast-main">
        <span className="big-sm">{rupees(row.amount_forecast)}</span>
        <span className="soft">
          likely {rupees(row.amount_low)} to {rupees(row.amount_high)}
        </span>
      </div>
      <p className="soft">
        About {row.units_forecast.toFixed(0)} units by the end of the cycle (
        {row.units_so_far.toFixed(0)} so far), based on {row.days_of_data} day
        {row.days_of_data === 1 ? "" : "s"} of your usage. Updated{" "}
        {ago(row.generated_at, Date.now())}.
        {row.days_of_data < 7 &&
          " This is an early estimate and gets better as we learn your week."}
      </p>
      {over && (
        <p className="msg msg-error">
          At this pace you will pass your {rupees(budget)} budget by about{" "}
          {rupees(row.amount_forecast - budget)}.
        </p>
      )}
    </section>
  );
}
