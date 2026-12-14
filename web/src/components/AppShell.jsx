import { useCallback, useEffect, useState } from "react";
import { NavLink, Navigate, Outlet, useLocation } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";
import { DeviceProvider } from "../devices/DeviceContext";
import { Capacitor } from "@capacitor/core";

const LOGGED_OUT_HOME = Capacitor.isNativePlatform() ? "/login" : "/welcome";

function useUnreadAlerts() {
  const [count, setCount] = useState(0);
  const { pathname } = useLocation();

  const load = useCallback(async () => {
    const { count } = await supabase
      .from("alerts")
      .select("id", { count: "exact", head: true })
      .eq("is_read", false);
    setCount(count ?? 0);
  }, []);

  useEffect(() => {
    const channel = supabase
      .channel("alerts-badge")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "alerts" },
        load,
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [load]);

  useEffect(() => {
    load();
  }, [pathname, load]); // also refresh on every navigation

  return count;
}

function Layout() {
  const unread = useUnreadAlerts();
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <span className="brand">WattWise</span>
        <NavLink to="/" end>
          Dashboard
        </NavLink>
        <NavLink to="/history">History</NavLink>
        <NavLink to="/analysis">Analysis</NavLink>
        <NavLink to="/alerts">
          Alerts
          {unread > 0 && (
            <span className="badge" aria-label={`${unread} unread`}>
              {unread}
            </span>
          )}
        </NavLink>
        <NavLink to="/settings">Settings</NavLink>
        <button className="nav-out" onClick={() => supabase.auth.signOut()}>
          Log out
        </button>
      </nav>
      <main className="page">
        <Outlet />
      </main>
    </div>
  );
}

export default function AppShell() {
  const { session, loading } = useAuth();
  if (loading) return <div className="boot">Loading…</div>;
  if (!session) return <Navigate to={LOGGED_OUT_HOME} replace />;
  return (
    <DeviceProvider>
      <Layout />
    </DeviceProvider>
  );
}
