import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { fmtStamp } from "../lib/format";

const TYPE_LABEL = {
  voltage_sag: "Voltage sag",
  voltage_spike: "Voltage spike",
  anomaly: "Unusual usage",
  idle_load: "Standby load",
  budget: "Budget",
};

export default function Alerts() {
  const [alerts, setAlerts] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("alerts")
      .select("id, type, severity, message, is_read, created_at")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) setError(error.message);
    else {
      setAlerts(data);
      setError("");
    }
  }, []);

  useEffect(() => {
    load();
    const channel = supabase
      .channel("alerts-page")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "alerts" },
        load,
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [load]);

  async function markAllRead() {
    const { error } = await supabase
      .from("alerts")
      .update({ is_read: true })
      .eq("is_read", false);
    if (error) setError(error.message);
    else load();
  }

  const hasUnread = alerts?.some((a) => !a.is_read);

  return (
    <>
      <h1>Alerts</h1>
      {error && (
        <p className="msg msg-error" role="alert">
          {error}
        </p>
      )}
      {alerts === null && !error && <p className="lead">Loading…</p>}
      {alerts?.length === 0 && (
        <p className="lead">
          No alerts yet. We’ll tell you here when something looks wrong with
          your power.
        </p>
      )}
      {hasUnread && (
        <button className="textbtn" onClick={markAllRead}>
          Mark all as read
        </button>
      )}

      <ul className="alerts">
        {alerts?.map((a) => (
          <li
            key={a.id}
            className={`alert-item ${a.is_read ? "read" : "unread"}`}
          >
            <div className="alert-title">{TYPE_LABEL[a.type] ?? a.type}</div>
            <div>{a.message}</div>
            <div className="soft">{fmtStamp(a.created_at)}</div>
          </li>
        ))}
      </ul>
    </>
  );
}
