import { useState } from "react";
import { Navigate } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";

const SITE_URL =
  (Capacitor.isNativePlatform()
    ? import.meta.env.VITE_SITE_URL
    : window.location.origin) || "";

const LEAD = {
  login: "See what your power costs before the bill arrives.",
  signup: "See what your power costs before the bill arrives.",
  forgot:
    "Enter your email and we will send you a link to choose a new password.",
};

export default function Auth() {
  const { session } = useAuth();
  const [mode, setMode] = useState("login"); // 'login' | 'signup' | 'forgot'
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  if (session) return <Navigate to="/" replace />;

  function switchMode(next) {
    setMode(next);
    setPassword("");
    setError("");
    setNotice("");
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");

    if (mode === "forgot") {
      const { error } = await supabase.auth.resetPasswordForEmail(
        email.trim(),
        {
          redirectTo: SITE_URL
            ? `${SITE_URL.replace(/\/$/, "")}/reset-password`
            : undefined,
        },
      );
      if (error) {
        console.error("Password reset request failed:", error);
        setError(
          error.status === 429
            ? "Too many requests. Please wait a minute and try again."
            : "We could not send the email right now. Please try again later.",
        );
      } else {
        // Same message whether or not the account exists, so nobody can use this form to find out who has one.
        setNotice(
          "If an account exists for that email, a reset link is on its way. Check your spam folder too.",
        );
      }
    } else if (mode === "signup") {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } }, // read by the handle_new_user trigger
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

  const buttonText = {
    login: "Log in",
    signup: "Create account",
    forgot: "Send reset link",
  }[mode];

  return (
    <div className="auth">
      <div className="auth-box">
        <h1>WattWise</h1>
        <p className="lead">{LEAD[mode]}</p>

        <form onSubmit={handleSubmit}>
          {mode === "signup" && (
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
          {mode !== "forgot" && (
            <div className="field">
              <label htmlFor="password">Password</label>
              <input
                id="password"
                type="password"
                minLength={8}
                required
                value={password}
                autoComplete={
                  mode === "signup" ? "new-password" : "current-password"
                }
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          )}
          {mode === "login" && (
            <p className="forgot">
              <button
                type="button"
                className="textbtn"
                onClick={() => switchMode("forgot")}
              >
                Forgot password?
              </button>
            </p>
          )}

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
            {busy ? "Please wait…" : buttonText}
          </button>
        </form>

        <p className="switch">
          {mode === "login" && (
            <>
              New to WattWise?{" "}
              <button
                className="textbtn"
                type="button"
                onClick={() => switchMode("signup")}
              >
                Create an account
              </button>
            </>
          )}
          {mode === "signup" && (
            <>
              Already have an account?{" "}
              <button
                className="textbtn"
                type="button"
                onClick={() => switchMode("login")}
              >
                Log in
              </button>
            </>
          )}
          {mode === "forgot" && (
            <button
              className="textbtn"
              type="button"
              onClick={() => switchMode("login")}
            >
              Back to log in
            </button>
          )}
        </p>
      </div>
    </div>
  );
}
