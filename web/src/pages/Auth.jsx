import { useState } from "react";
import { Navigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";

export default function Auth() {
  const { session } = useAuth();
  const [mode, setMode] = useState("login");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  if (session) return <Navigate to="/" replace />;

  const isSignup = mode === "signup";

  async function handleSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");

    if (isSignup) {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } },
      });
      if (error) setError(error.message);
      else if (!data.session)
        setNotice(
          "Account created. Confirm it from the email we sent, then log in.",
        );
    } else {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) setError(error.message);
    }
    setBusy(false);
  }

  return (
    <div className="auth">
      <div className="auth-box">
        <h1>WattWise</h1>
        <p className="lead">
          See what your power costs before the bill arrives.
        </p>

        <form onSubmit={handleSubmit}>
          {isSignup && (
            <div className="field">
              <label htmlFor="name">Your name</label>
              <input
                id="name"
                autoComplete="name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              minLength={8}
              required
              value={password}
              autoComplete={isSignup ? "new-password" : "current-password"}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>

          {error && (
            <p className="msg msg-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="msg msg-notice" role="status">
              {notice}
            </p>
          )}

          <button className="btn" disabled={busy}>
            {busy ? "Please wait…" : isSignup ? "Create account" : "Log in"}
          </button>
        </form>

        <p className="switch">
          {isSignup ? "Already have an account?" : "New to WattWise?"}{" "}
          <button
            className="textbtn"
            type="button"
            onClick={() => {
              setMode(isSignup ? "login" : "signup");
              setError("");
              setNotice("");
            }}
          >
            {isSignup ? "Log in" : "Create an account"}
          </button>
        </p>
      </div>
    </div>
  );
}
