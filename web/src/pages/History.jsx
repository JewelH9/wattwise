import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ResponsiveContainer,
} from "recharts";
import { supabase } from "../lib/supabase";
import { useDevices } from "../devices/DeviceContext";
import { fmtDay, fmtTime } from "../lib/format";

const RANGES = [
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
];
const COLOR = { signal: "#0A6FA8", grid: "#C9D1D6", text: "#52616F" };

export default function History() {
  const { device } = useDevices();
  const deviceId = device?.id;
  const [range, setRange] = useState("day");
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!deviceId) return;
    let alive = true;
    setRows(null);
    supabase
      .rpc("history", { p_device: deviceId, p_range: range })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) setError(error.message);
        else {
          setError("");
          setRows(data);
        }
      });
    return () => {
      alive = false;
    };
  }, [deviceId, range]);

  if (!device) {
    return (
      <>
        <h1>History</h1>
        <p className="lead">
          Add a device to see your usage over time.{" "}
          <Link to="/link">Add a device</Link>
        </p>
      </>
    );
  }

  const isDay = range === "day";
  const data = (rows ?? []).map((r) => ({
    label: isDay ? fmtTime(r.bucket_start) : fmtDay(r.bucket_start),
    avg: Math.round(r.avg_w),
    peak: Math.round(r.peak_w),
    kwh: Number(r.kwh.toFixed(2)),
  }));

  const facts = [];
  if (data.length) {
    if (isDay) {
      facts.push([
        "Highest power",
        `${Math.max(...data.map((d) => d.peak))} W`,
      ]);
      facts.push([
        "Average power",
        `${Math.round(data.reduce((a, d) => a + d.avg, 0) / data.length)} W`,
      ]);
    } else {
      const total = data.reduce((a, d) => a + d.kwh, 0);
      facts.push(["Total used", `${total.toFixed(1)} kWh`]);
      facts.push(["Daily average", `${(total / data.length).toFixed(1)} kWh`]);
    }
  }

  const axis = { stroke: COLOR.text, fontSize: 12, tickLine: false };

  return (
    <>
      <h1>History</h1>
      <div className="seg" role="group" aria-label="Time range">
        {RANGES.map((r) => (
          <button
            key={r.id}
            aria-pressed={range === r.id}
            onClick={() => setRange(r.id)}
          >
            {r.label}
          </button>
        ))}
      </div>

      {error && (
        <p className="msg msg-error" role="alert">
          {error}
        </p>
      )}
      {rows === null && !error && <p className="lead">Loading…</p>}
      {rows?.length === 0 && (
        <p className="lead">No readings in this period yet.</p>
      )}

      {data.length > 0 && (
        <>
          <div className="chart">
            <ResponsiveContainer width="100%" height="100%">
              {isDay ? (
                <AreaChart
                  data={data}
                  margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                >
                  <CartesianGrid stroke={COLOR.grid} vertical={false} />
                  <XAxis dataKey="label" {...axis} minTickGap={40} />
                  <YAxis {...axis} unit=" W" />
                  <Tooltip formatter={(v) => [`${v} W`, "Average power"]} />
                  <Area
                    type="monotone"
                    dataKey="avg"
                    stroke={COLOR.signal}
                    strokeWidth={2}
                    fill={COLOR.signal}
                    fillOpacity={0.12}
                  />
                </AreaChart>
              ) : (
                <BarChart
                  data={data}
                  margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                >
                  <CartesianGrid stroke={COLOR.grid} vertical={false} />
                  <XAxis dataKey="label" {...axis} minTickGap={16} />
                  <YAxis {...axis} unit=" kWh" />
                  <Tooltip formatter={(v) => [`${v} kWh`, "Energy"]} />
                  <Bar
                    dataKey="kwh"
                    fill={COLOR.signal}
                    radius={[2, 2, 0, 0]}
                  />
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>
          <dl className="facts">
            {facts.map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </>
  );
}
