import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";

const REPO = "JewelH9/wattwise";
const APK_URL = `https://github.com/${REPO}/releases/latest/download/wattwise.apk`;
const REPO_URL = `https://github.com/${REPO}`;

const FEATURES = [
  [
    "Live usage",
    "Watts, volts and amps update every few seconds, so you can see what switching something on really does.",
  ],
  [
    "Bill prediction",
    "A forecast for the end of the cycle with a likely range, using your own tariff slabs.",
  ],
  [
    "Alerts in plain language",
    "Learns what is normal for your home and tells you when something stays on or spikes.",
  ],
  [
    "Always-on cost",
    "Shows the power your home uses even when it seems idle, and what that costs you each month.",
  ],
];

export default function Landing() {
  const { session } = useAuth();

  return (
    <div className="landing">
      <header className="landing-top">
        <span className="landing-brand">WattWise</span>
        <span className="guide-nav">
          <Link className="textbtn" to="/guide">
            Setup guide
          </Link>
          <a className="textbtn" href={REPO_URL}>
            Source code
          </a>
        </span>
      </header>
      <main>
        <section className="hero">
          <h1>See what your power costs before the bill arrives.</h1>
          <p className="lead">
            WattWise reads your home’s electricity use, learns what is normal,
            and warns you when something is wasting power. It runs in your
            browser and as an Android app.
          </p>
          <div className="hero-actions">
            <a className="btn btn-inline" href={APK_URL}>
              Download for Android
            </a>
            <Link
              className="btn btn-inline btn-light"
              to={session ? "/" : "/login"}
            >
              {session ? "Open dashboard" : "Use in browser"}
            </Link>
            <Link className="btn btn-inline btn-light" to="/guide">
              How to set it up
            </Link>
          </div>
          <p className="soft">Android 7 or newer. Free.</p>
        </section>

        <section aria-label="Features">
          <ul className="features">
            {FEATURES.map(([title, text]) => (
              <li key={title}>
                <h2>{title}</h2>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="install">
          <h2>Installing the Android app</h2>
          <details>
            <summary>Step by step</summary>
            <ol>
              <li>
                Tap <strong>Download for Android</strong> and open the
                downloaded file.
              </li>
              <li>
                If Android asks, allow your browser to install apps from this
                source.
              </li>
              <li>
                If Google Play Protect warns about an unknown developer, choose
                <strong> More details</strong>, then{" "}
                <strong>Install anyway</strong>. The app is signed by its
                developer and the source code is public.
              </li>
            </ol>
          </details>
          <details>
            <summary>On iPhone or a computer</summary>
            <p>
              Android apps do not install on iPhones. Open this site in your
              browser and sign in there. On a phone, use the browser’s{" "}
              <strong>Add to Home Screen</strong> option to put WattWise on your
              home screen.
            </p>
          </details>
        </section>
      </main>

      <footer className="landing-foot soft">
        A portfolio project: ESP32 energy monitor, Supabase backend, React web
        app, Android app.
      </footer>
    </div>
  );
}
