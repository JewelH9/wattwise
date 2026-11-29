import { NavLink, Navigate, Outlet } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";

export default function AppShell() {
  const { session, loading } = useAuth();

  if (loading) return <div className="boot">Loading…</div>;
  if (!session) return <Navigate to="/login" replace />;

  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <span className="brand">WattWise</span>
        <NavLink to="/" end>
          Dashboard
        </NavLink>
        <NavLink to="/link">Add device</NavLink>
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
