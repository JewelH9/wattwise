import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";

export default function ResetPassword() {
  const navigate = useNavigate();
  const [state, setState] = useState("checking"); // checking | ready | invalid | done
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    // getSession waits for Supabase to read the link, so a valid link gives us a (recovery) session.
    supabase.auth.getSession().then(({ data }) => {
      if (alive) setState(data.session ? "ready" : "invalid");
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY" && alive) setState("ready");
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    if (password.length < 8) return setError("Use at least 8 characters.");
    if (password !== confirm)
      return setError("The two passwords do not match.");

    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setBusy(false);
      return setError(error.message);
    }
    // If someone else had access, this logs every other device out. This one stays signed in.
    await supabase.auth.signOut({ scope: "others" });
    setBusy(false);
    setState("done");
    setTimeout(() => navigate("/", { replace: true }), 1500);
  }

  return (
    <div className="auth">
      <div className="auth-box">
        <h1>WattWise</h1>

        {state === "checking" && <p className="lead">Checking your link…</p>}

        {state === "invalid" && (
          <>
            <p className="lead">
              This reset link is invalid or has expired. Reset links work once
              and only for a short time.
            </p>
            <Link className="btn btn-inline" to="/login">
              Request a new link
            </Link>
          </>
        )}

        {state === "ready" && (
          <>
            <p className="lead">Choose a new password.</p>
            <form onSubmit={handleSubmit}>
              <div className="field">
                <label htmlFor="new-password">New password</label>
                <input
                  id="new-password"
                  type="password"
                  minLength={8}
                  required
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="confirm-password">Confirm new password</label>
                <input
                  id="confirm-password"
                  type="password"
                  minLength={8}
                  required
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              </div>
              {error && (
                <p className="msg msg-error" role="alert">
                  {error}
                </p>
              )}
              <button className="btn" disabled={busy}>
                {busy ? "Saving…" : "Save new password"}
              </button>
            </form>
          </>
        )}

        {state === "done" && (
          <p className="msg msg-notice" role="status">
            Password updated. Taking you to your dashboard…
          </p>
        )}
      </div>
    </div>
  );
}
