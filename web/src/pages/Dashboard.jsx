import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";

const ONLINE_WINDOW_MS = 60_000; // no heartbeat for a minute = offline

function ago(ts, now) {
  if (!ts) return "never";
  const s = Math.max(0, Math.round((now - new Date(ts).getTime()) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export default function Dashboard() {
  const [devices, setDevices] = useState(null);
  const [error, setError] = useState("");
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    async function load() {
      const { data, error } = await supabase
        .from("devices")
        .select("id, name, last_seen")
        .order("created_at");
      if (!alive) return;
      if (error) setError(error.message);
      else setDevices(data);
      setNow(Date.now());
    }
    load();
    const timer = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <>
      <h1>Dashboard</h1>
      {error && (
        <p className="msg msg-error" role="alert">
          {error}
        </p>
      )}
      {devices === null && !error && (
        <p className="lead">Loading your devices…</p>
      )}

      {devices?.length === 0 && (
        <p className="lead">
          No devices yet. <Link to="/link">Add your first device</Link> to start
          seeing your usage.
        </p>
      )}

      <ul className="devices">
        {devices?.map((d) => {
          const online =
            d.last_seen &&
            now - new Date(d.last_seen).getTime() < ONLINE_WINDOW_MS;
          return (
            <li key={d.id} className="device">
              <div>
                <strong>{d.name}</strong>
                <div className="soft">Last reading {ago(d.last_seen, now)}</div>
              </div>
              <span className={`status ${online ? "online" : ""}`}>
                {online ? "Online" : "Offline"}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}
