import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";

// ---------- project links (change REPO if the repository moves) ----------
const REPO = "JewelH9/wattwise";
const OWNER_EMAIL = "jewelhossain9091@gmail.com"; // optional: add an address for private questions
const REPO_URL = `https://github.com/${REPO}`;
const ZIP_URL = `${REPO_URL}/archive/refs/heads/main.zip`;
const APK_URL = `${REPO_URL}/releases/latest/download/wattwise.apk`;
const issueUrl = (title, body) =>
  `${REPO_URL}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;

const REQUEST_URL = issueUrl(
  "Device request",
  `Hi! I would like a WattWise device ID and key.

The name I used when I signed up in the app:
What I want to monitor (one room, one appliance, my whole flat):
I already have an ESP32 and a PZEM-004T: yes / no

IMPORTANT: this issue is public. Do not write passwords, keys or Wi-Fi details here.`,
);

const PROBLEM_URL = issueUrl(
  "Setup problem",
  `What I was doing (which step of the guide):
What I expected:
What happened (paste any error text from the Serial Monitor or the app):
My computer / phone and browser or Android version:

IMPORTANT: this issue is public. Remove passwords, keys and Wi-Fi details before posting.`,
);

// ---------- the device-code generator ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX64 = /^[0-9a-f]{64}$/i;

// Make a value safe inside a C++ string: remove control characters, escape \ " and ?
const cEscape = (s) =>
  String(s)
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\?/g, "\\?");

export function checkSecrets({ ssid, pass, deviceId, deviceKey }) {
  const problems = [];
  const ssidBytes = new TextEncoder().encode(ssid).length;
  if (ssidBytes < 1 || ssidBytes > 32)
    problems.push("The Wi-Fi name must be 1 to 32 characters.");
  if (pass.length > 0 && (pass.length < 8 || pass.length > 63)) {
    problems.push(
      "A Wi-Fi password is 8 to 63 characters. Leave it empty only for an open network.",
    );
  }
  if (!UUID.test(deviceId.trim()))
    problems.push(
      "The device ID looks like 8f3c1a2e-0b4d-4c5e-9a6b-1234567890ab (letters, numbers and dashes).",
    );
  if (!HEX64.test(deviceKey.trim()))
    problems.push("The device key is 64 letters and numbers with no spaces.");
  return problems;
}

export function buildSecrets({
  ssid,
  pass,
  deviceId,
  deviceKey,
  url,
  anonKey,
}) {
  return `#pragma once

// WattWise device settings.
// KEEP THIS FILE PRIVATE: never post it online or upload it to GitHub.

#define WIFI_SSID     "${cEscape(ssid)}"
#define WIFI_PASS     "${cEscape(pass)}"
#define WIFI_CHANNEL  0              // 0 = find your Wi-Fi automatically (it must be a 2.4 GHz network)

#define SUPABASE_URL  "${cEscape(url)}"
#define SUPABASE_KEY  "${cEscape(anonKey)}"   // public key: safe to include

#define DEVICE_ID     "${cEscape(deviceId.trim())}"
#define DEVICE_KEY    "${cEscape(deviceKey.trim())}"
`;
}

function SecretsGenerator() {
  const [f, setF] = useState({
    ssid: "",
    pass: "",
    deviceId: "",
    deviceKey: "",
  });
  const [showPass, setShowPass] = useState(false);
  const [copied, setCopied] = useState("");
  const url = import.meta.env.VITE_SUPABASE_URL ?? "";
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? "";

  const set = (k) => (e) => {
    setCopied("");
    setF({ ...f, [k]: e.target.value });
  };
  const filled = f.ssid && f.deviceId && f.deviceKey;
  const problems = filled ? checkSecrets(f) : [];
  const ready = filled && problems.length === 0;
  const code = ready ? buildSecrets({ ...f, url, anonKey }) : "";

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied("Copied. Now paste it into your secrets.h file.");
    } catch {
      setCopied(
        "Your browser blocked copying. Select the text above and copy it by hand.",
      );
    }
  }

  return (
    <div className="gen">
      <p className="soft">
        Everything here happens in your browser. Nothing you type is sent
        anywhere or stored.
      </p>
      <div className="gen-form">
        <div className="field">
          <label htmlFor="g-ssid">Wi-Fi name</label>
          <input
            id="g-ssid"
            value={f.ssid}
            onChange={set("ssid")}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="field">
          <label htmlFor="g-pass">Wi-Fi password</label>
          <input
            id="g-pass"
            type={showPass ? "text" : "password"}
            value={f.pass}
            onChange={set("pass")}
            autoComplete="off"
            spellCheck={false}
          />
          <label className="check">
            <input
              type="checkbox"
              checked={showPass}
              onChange={(e) => setShowPass(e.target.checked)}
            />{" "}
            Show password
          </label>
        </div>
        <div className="field">
          <label htmlFor="g-id">Device ID (from the owner)</label>
          <input
            id="g-id"
            value={f.deviceId}
            onChange={set("deviceId")}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="field">
          <label htmlFor="g-key">Device key (from the owner)</label>
          <input
            id="g-key"
            value={f.deviceKey}
            onChange={set("deviceKey")}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </div>

      {problems.length > 0 && (
        <ul className="msg msg-error gen-problems" role="alert">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {!filled && (
        <p className="soft">
          Fill in all the boxes except the password (if your Wi-Fi is open) and
          your file appears here.
        </p>
      )}

      {ready && (
        <>
          <pre className="code-block" aria-label="Your secrets.h file">
            <code>{code}</code>
          </pre>
          <button className="btn btn-inline" onClick={copy}>
            Copy the code
          </button>
          {copied && (
            <p className="msg msg-notice" role="status">
              {copied}
            </p>
          )}
          <p className="soft">
            The web address and public key were filled in for you. Never share
            this file: it holds your Wi-Fi password and device key.
          </p>
        </>
      )}
    </div>
  );
}

// ---------- small building blocks ----------
function Step({ n, id, title, children }) {
  return (
    <section className="step" id={id}>
      <div className="step-head">
        <span className="step-num" aria-hidden="true">
          {n}
        </span>
        <h2>{title}</h2>
      </div>
      <div className="step-body">{children}</div>
    </section>
  );
}

function Callout({ kind, title, children }) {
  return (
    <aside className={`callout callout-${kind}`}>
      <strong>{title}</strong>
      {children}
    </aside>
  );
}

const TOC = [
  ["what", "What is WattWise?"],
  ["saves", "How it helps you save"],
  ["need", "What you need"],
  ["safety", "Safety first"],
  ["step-1", "1. Create your account"],
  ["step-2", "2. Get your device ID and key"],
  ["step-3", "3. Install Arduino IDE"],
  ["step-4", "4. Download the code"],
  ["step-5", "5. Make your secrets.h"],
  ["step-6", "6. Test with fake data"],
  ["step-7", "7. Build the sensor box"],
  ["step-8", "8. Switch to the real sensor"],
  ["step-9", "9. Set your tariff"],
  ["step-10", "10. What to expect"],
  ["help", "Problems and questions"],
];

// ---------- the page ----------
export default function Guide() {
  const { session } = useAuth();

  return (
    <div className="guide">
      <header className="guide-top">
        <Link className="landing-brand" to={session ? "/" : "/welcome"}>
          WattWise
        </Link>
        <nav className="guide-nav" aria-label="Guide">
          <Link className="textbtn" to={session ? "/" : "/login"}>
            {session ? "Open dashboard" : "Log in"}
          </Link>
          <a className="textbtn" href={REPO_URL}>
            Source code
          </a>
        </nav>
      </header>

      <div className="guide-grid">
        <nav className="toc" aria-label="On this page">
          <details open>
            <summary>On this page</summary>
            <ol>
              {TOC.map(([id, label]) => (
                <li key={id}>
                  <a href={`#${id}`}>{label}</a>
                </li>
              ))}
            </ol>
          </details>
        </nav>

        <main className="guide-main">
          <h1>Set up WattWise</h1>
          <p className="lead">
            Everything you need, from buying the parts to seeing your first
            reading. You do not need any experience. Take it one step at a time.
          </p>

          <div className="paths">
            <div>
              <strong>Just look around</strong>
              <span className="soft">
                5 minutes, nothing to buy. Do step 1 only.
              </span>
            </div>
            <div>
              <strong>Try it with fake data</strong>
              <span className="soft">
                About 1 hour, needs an ESP32. Steps 1 to 6. No mains
                electricity.
              </span>
            </div>
            <div>
              <strong>Measure your real power</strong>
              <span className="soft">
                A few hours, plus parts. All steps. Needs an experienced helper.
              </span>
            </div>
          </div>

          <section id="what" className="block">
            <h2>What is WattWise?</h2>
            <p>
              WattWise is a small device that measures how much electricity you
              use and sends the numbers to this app through your Wi-Fi. The app
              shows your usage live, predicts your bill, and warns you when
              something looks wrong.
            </p>
            <p>
              It is a <strong>meter</strong>, not a smart plug. It never
              switches anything on or off. It only watches and reports, so any
              savings come from what you do after seeing the numbers.
            </p>
            <p className="soft">
              The device has two parts: an <strong>ESP32</strong> (a tiny
              computer with Wi-Fi) and a <strong>PZEM-004T</strong>
              (the chip that actually measures voltage, current and power).
            </p>
          </section>

          <section id="saves" className="block">
            <h2>How it helps you save energy</h2>
            <p>
              You cannot reduce what you cannot see. WattWise helps in six
              practical ways:
            </p>
            <ol className="plain">
              <li>
                <strong>It makes your use visible.</strong> Switch something on
                and watch the number jump. People quickly learn which things are
                expensive and which are not.
              </li>
              <li>
                <strong>It finds always-on waste.</strong> The{" "}
                <em>Always-on load</em> card shows what your home uses even when
                nobody is using anything, and what that costs each month.
                Example: a device that draws 10 W all day and night uses 10 × 24
                × 30 ÷ 1000 = 7.2 units a month.
              </li>
              <li>
                <strong>It shows where you are on your tariff.</strong> Many
                electricity bills charge a higher rate once you pass a set
                number of units. The <em>tariff ladder</em> shows how many units
                are left before the rate rises, and the date you will reach it
                at your current pace.
              </li>
              <li>
                <strong>It shows what just cost you money.</strong> The{" "}
                <em>Biggest power events</em> table lists heavy loads (an air
                conditioner, a water heater) with how long they ran and what
                they cost.
              </li>
              <li>
                <strong>It warns you early.</strong> Alerts tell you about
                unusual use, such as something left on, and about unsafe voltage
                that can damage appliances.
              </li>
              <li>
                <strong>It predicts your bill.</strong> You see the likely bill
                in the middle of the month, while you can still change your
                habits.
              </li>
            </ol>
            <p>
              <strong>What does research say?</strong> Studies of home energy
              feedback find a wide range of results: from no saving at all in
              some trials to around 20% in others. Large trials average roughly
              4% to 12%. Most studies were in colder, wealthier countries, and
              the savings depend on what people do after they see the numbers.
              WattWise cannot promise a saving. It gives you the information to
              find one.
            </p>
          </section>

          <section id="need" className="block">
            <h2>What you need</h2>
            <p className="soft">
              Roughly ₹2,000 to ₹2,500 if you buy everything new, and less if
              you already own some of it. Prices change, so check before you
              buy.
            </p>
            <div className="table-wrap">
              <table className="guide-table">
                <thead>
                  <tr>
                    <th scope="col">Item</th>
                    <th scope="col">What it is for</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <strong>ESP32 DevKit board</strong> and a USB data cable
                    </td>
                    <td>
                      The brain: it reads the sensor and sends data over Wi-Fi.
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <strong>PZEM-004T V3.0, 100A, with CT coil</strong>
                    </td>
                    <td>
                      The sensor. The listing must say <strong>V3.0</strong>,{" "}
                      <strong>TTL / Modbus</strong>, and that the{" "}
                      <strong>CT coil is included</strong>. Avoid “10A”
                      versions.
                    </td>
                  </tr>
                  <tr>
                    <td>Plastic (ABS) enclosure box</td>
                    <td>Keeps all mains wiring inside a closed box.</td>
                  </tr>
                  <tr>
                    <td>3-pin plug and 3-pin socket (ISI marked)</td>
                    <td>
                      The box plugs into the wall, and your appliance plugs into
                      the box.
                    </td>
                  </tr>
                  <tr>
                    <td>1.0 mm² flexible copper wire, about 2 metres</td>
                    <td>Wiring inside the box.</td>
                  </tr>
                  <tr>
                    <td>Fuse holder and 2 A fuses</td>
                    <td>A safety fuse on the live wire.</td>
                  </tr>
                  <tr>
                    <td>
                      2 to 3 lever connectors (Wago style) and wire ferrules
                    </td>
                    <td>Safe, tidy joints.</td>
                  </tr>
                  <tr>
                    <td>Digital multimeter</td>
                    <td>To check the wiring before you switch it on.</td>
                  </tr>
                  <tr>
                    <td>Phone charger (5 V, 1 A)</td>
                    <td>Powers the ESP32 when it is installed.</td>
                  </tr>
                  <tr>
                    <td>A computer, and 2.4 GHz Wi-Fi</td>
                    <td>The ESP32 cannot use 5 GHz Wi-Fi.</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section id="safety" className="block">
            <Callout
              kind="safety"
              title="Safety first. Mains electricity can kill."
            >
              <ul>
                <li>
                  Steps 1 to 6 use only a USB cable and are completely safe.{" "}
                  <strong>Steps 7 and 8 involve mains voltage.</strong>
                </li>
                <li>
                  Do the mains steps only with an experienced person (an
                  electrician, or a teacher from an electronics lab) who checks
                  your finished box before you plug it in.
                </li>
                <li>
                  Always <strong>unplug the box from the wall</strong> before
                  touching anything inside it.
                </li>
                <li>
                  A plug-in box like this one is for loads up to about{" "}
                  <strong>1,000 W</strong> (a lamp or a fan). Not an air
                  conditioner, geyser, iron or heater.
                </li>
                <li>
                  To measure a whole room or flat through its switchboard,{" "}
                  <strong>hire a licensed electrician</strong>. Never open your
                  main electricity board yourself.
                </li>
                <li>
                  If you are not comfortable, stop after step 6. You will still
                  see how the app works.
                </li>
              </ul>
            </Callout>
          </section>

          <Step n="1" id="step-1" title="Create your account">
            <p>
              Open the WattWise website and tap <strong>Use in browser</strong>,
              or <a href={APK_URL}>download the Android app</a>.
            </p>
            <ol className="plain">
              <li>
                Tap <strong>Create an account</strong>.
              </li>
              <li>
                Enter your name, your email, and a password of at least 8
                characters. Use a password you do not use anywhere else.
              </li>
              <li>
                If you forget it later, tap <strong>Forgot password?</strong> on
                the login page. The reset link can land in your spam folder.
              </li>
            </ol>
            <p className="soft">
              Android only: if the phone warns about an app from an unknown
              developer, choose <strong>More details</strong>, then{" "}
              <strong>Install anyway</strong>. On an iPhone, use the website and
              choose <strong>Add to Home Screen</strong>.
            </p>
          </Step>

          <Step n="2" id="step-2" title="Get your device ID and key">
            <p>
              Every WattWise device has three things. Think of them like this:
            </p>
            <ul className="plain">
              <li>
                <strong>Device ID</strong> is like a username. It says which
                device is talking.
              </li>
              <li>
                <strong>Device key</strong> is like a password. It proves the
                device is really yours.
              </li>
              <li>
                <strong>Pairing code</strong> is like an invitation. You type it
                into the app to link the device to your account.
              </li>
            </ul>
            <p>
              The project owner creates these for you. Open a request on GitHub
              (a free GitHub account is needed):
            </p>
            <p>
              <a className="btn btn-inline" href={REQUEST_URL}>
                Request a device on GitHub
              </a>
            </p>
            <p>
              The owner will send your ID, key and pairing code to you{" "}
              <strong>privately</strong>.{" "}
              {OWNER_EMAIL && (
                <>
                  You can also write to{" "}
                  <a href={`mailto:${OWNER_EMAIL}`}>{OWNER_EMAIL}</a>.{" "}
                </>
              )}
            </p>
            <Callout kind="tip" title="Never post your key in public">
              GitHub issues are public. Do not put a device key, a password or
              your Wi-Fi details in an issue. Anyone with your key could send
              fake readings to your device.
            </Callout>
          </Step>

          <Step n="3" id="step-3" title="Install the Arduino IDE">
            <p>
              The Arduino IDE is the free program that puts the WattWise code
              onto your ESP32.
            </p>
            <ol className="plain">
              <li>
                Download <strong>Arduino IDE 2</strong> from
                arduino.cc/en/software and install it.
              </li>
              <li>
                Open <strong>File → Preferences</strong> (on a Mac: Arduino IDE
                → Settings). Find{" "}
                <strong>Additional boards manager URLs</strong> and paste this
                line, then press OK:
                <pre className="code-block">
                  <code>
                    https://espressif.github.io/arduino-esp32/package_esp32_index.json
                  </code>
                </pre>
              </li>
              <li>
                Open <strong>Tools → Board → Boards Manager</strong>, search for{" "}
                <strong>esp32</strong>, and install{" "}
                <strong>“esp32 by Espressif Systems”</strong>. This takes a few
                minutes.
              </li>
              <li>
                Plug the ESP32 into your computer with a USB <em>data</em> cable
                (some cables only charge). If no port appears under{" "}
                <strong>Tools → Port</strong>, install the USB driver for your
                board’s chip. The chip name (CP210x or CH340) is printed on the
                board.
              </li>
            </ol>
            <p className="soft">
              You do not need to install any extra libraries.
            </p>
          </Step>

          <Step n="4" id="step-4" title="Download the WattWise code">
            <p>
              <a className="btn btn-inline" href={ZIP_URL}>
                Download the code (ZIP)
              </a>
            </p>
            <ol className="plain">
              <li>
                Unzip the file. Inside, open the folder{" "}
                <strong>firmware → wattwise</strong>.
              </li>
              <li>
                Double-click <strong>wattwise.ino</strong>. The Arduino IDE
                opens it with three tabs: <code>wattwise.ino</code>,{" "}
                <code>pzem_sensor.h</code> and <code>simulator.h</code>. Keep
                the folder name exactly <code>wattwise</code>.
              </li>
              <li>
                Choose <strong>Tools → Board → esp32 → ESP32 Dev Module</strong>
                , and your port under <strong>Tools → Port</strong>.
              </li>
            </ol>
          </Step>

          <Step n="5" id="step-5" title="Make your secrets.h file">
            <p>
              The code needs a file called <code>secrets.h</code> with your
              Wi-Fi details and your device ID and key. This tool writes it for
              you.
            </p>
            <SecretsGenerator />
            <p>
              <strong>Adding the file:</strong> in the Arduino IDE, click the{" "}
              <strong>⋮</strong> menu next to the tabs, choose{" "}
              <strong>New Tab</strong>, name it <code>secrets.h</code>, paste
              the code, and press Ctrl+S. Or create the file in the same folder
              with Notepad, and make sure it is not saved as{" "}
              <code>secrets.h.txt</code>.
            </p>
          </Step>

          <Step n="6" id="step-6" title="Test with fake data (no mains needed)">
            <p>
              This proves your Wi-Fi, your ID and your key all work, before you
              touch any electricity.
            </p>
            <ol className="plain">
              <li>
                In <code>wattwise.ino</code>, find this line and change the{" "}
                <strong>1</strong> to a <strong>0</strong>:
                <pre className="code-block">
                  <code>
                    #define USE_PZEM 0 // 0 = fake data, 1 = real sensor
                  </code>
                </pre>
              </li>
              <li>
                Click the <strong>Upload</strong> arrow. If it is stuck on
                “Connecting…”, press and hold the <strong>BOOT</strong> button
                on the board until it starts.
              </li>
              <li>
                Open the <strong>Serial Monitor</strong> (the magnifying-glass
                icon, top right) and set the speed to <strong>115200</strong>.
              </li>
              <li>
                You should see <code>Wi-Fi connected</code>, then lines of
                readings, then <code>sent 1 reading(s), 0 left in buffer</code>.
              </li>
              <li>
                In the WattWise app, open <strong>Add device</strong> and type
                your <strong>pairing code</strong>. Your dashboard should show
                the device as <strong>Online</strong>, with moving numbers.
              </li>
            </ol>
            <Callout kind="tip" title="Those numbers are pretend">
              The fake data imitates an imaginary house. Before measuring your
              real power, wipe it: in the app go to
              <strong> Settings → Start from zero</strong> and type the device
              name to confirm.
            </Callout>
          </Step>

          <Step n="7" id="step-7" title="Build the sensor box (mains)">
            <Callout
              kind="safety"
              title="Stop and read the safety box above first"
            >
              Do this step with an experienced helper. Nothing here should be
              plugged into the wall until the checks below pass and your helper
              has looked at the box.
            </Callout>
            <h3>The idea</h3>
            <p>
              The box sits between the wall socket and your appliance. Live and
              neutral wires go to the PZEM so it can read the voltage. The
              appliance’s live wire passes{" "}
              <strong>once through the CT ring</strong>, which measures the
              current without any electrical connection.
            </p>
            <pre className="code-block" aria-label="Wiring plan">
              <code>{`WALL SOCKET
    |
[3-pin plug]--cable-->  +------------------ closed plastic box ------------------+
                        | E (earth) ----------------------------------> socket E |
                        | L (live) --[2 A FUSE]--[connector A]--+--> PZEM "L"    |
                        |                                       +--> through the |
                        |                                           CT ring ---> |
                        |                                           socket L     |
                        | N (neutral) ------[connector B]--+--> PZEM "N"         |
                        |                                  +---------> socket N  |
                        | PZEM 4-wire header ---> out through a grommet -> ESP32 |
                        +--------------------------------------------------------+`}</code>
            </pre>
            <ul className="plain">
              <li>
                The CT ring goes around the <strong>live wire only</strong>.
                Never put both live and neutral through it, or it will read
                zero.
              </li>
              <li>
                The earth wire goes straight from plug to socket. It never
                touches the PZEM.
              </li>
              <li>
                Read the labels printed next to the four green screws on your
                PZEM before you connect anything. Two are for mains (
                <code>L</code>, <code>N</code>) and two are for the CT coil.
              </li>
              <li>
                The CT’s thin wires may be live while the box is plugged in.
                Never touch their bare ends.
              </li>
              <li>
                Fix every wire down, add strain relief where the cable enters,
                and screw the lid on.
              </li>
            </ul>
            <h3>Wiring the PZEM to the ESP32 (low voltage)</h3>
            <div className="table-wrap">
              <table className="guide-table">
                <thead>
                  <tr>
                    <th scope="col">PZEM 4-pin header</th>
                    <th scope="col">ESP32 pin</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>5V (or VCC)</td>
                    <td>VIN (the 5 V pin)</td>
                  </tr>
                  <tr>
                    <td>GND</td>
                    <td>GND</td>
                  </tr>
                  <tr>
                    <td>TX</td>
                    <td>GPIO 25</td>
                  </tr>
                  <tr>
                    <td>RX</td>
                    <td>GPIO 26</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="soft">
              Check the labels on your board; they win if they differ from this
              table. Before you connect the PZEM’s TX wire, set your multimeter
              to DC volts with the box unplugged and the ESP32 powered by USB.
              The TX pin should read no more than about 3.3 V. If it reads close
              to 5 V, ask your helper about adding a small voltage divider.
            </p>
            <h3>Checks with the box unplugged and the lid open</h3>
            <div className="table-wrap">
              <table className="guide-table">
                <thead>
                  <tr>
                    <th scope="col">
                      Check with a multimeter (beep / continuity mode)
                    </th>
                    <th scope="col">Expected</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Plug live pin to socket live slot</td>
                    <td>Beeps</td>
                  </tr>
                  <tr>
                    <td>Plug neutral pin to socket neutral slot</td>
                    <td>Beeps</td>
                  </tr>
                  <tr>
                    <td>Plug earth pin to socket earth slot</td>
                    <td>Beeps</td>
                  </tr>
                  <tr>
                    <td>Live to neutral</td>
                    <td>
                      <strong>No beep</strong> (a beep means a short circuit:
                      stop)
                    </td>
                  </tr>
                  <tr>
                    <td>Live to earth, and neutral to earth</td>
                    <td>No beep</td>
                  </tr>
                  <tr>
                    <td>
                      PZEM header GND to the PZEM <code>L</code> screw, then to
                      the <code>N</code> screw
                    </td>
                    <td>No beep (the sensor’s two sides must be separate)</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              Then check that every screw is tight, every wire has a ferrule,
              and no copper is showing.{" "}
              <strong>Now have your helper inspect the box.</strong>
            </p>
          </Step>

          <Step n="8" id="step-8" title="Switch to the real sensor">
            <ol className="plain">
              <li>
                <strong>Unplug the box from the wall</strong> before connecting
                your laptop.
              </li>
              <li>
                In <code>wattwise.ino</code>, change the line back:{" "}
                <code>#define USE_PZEM 1</code>. Upload as in step 6, then
                disconnect the USB cable.
              </li>
              <li>
                Power the ESP32 from a <strong>phone charger</strong>, not your
                laptop. While the box is plugged into the wall, never connect it
                to your laptop.
              </li>
              <li>
                Plug the box into the wall with nothing in its socket. The
                dashboard should show the device Online with a voltage of around
                230 V.
              </li>
              <li>
                Unplug the box, plug a lamp into its socket, plug it back in,
                and compare the watts shown with the number printed on the bulb.
                They should be close.
              </li>
              <li>
                If the watts read zero while the lamp is on, unplug everything
                and swap the two thin CT wires on the PZEM, or turn the CT ring
                around, then test again.
              </li>
            </ol>
            <p className="soft">
              Very small loads (a few watts) may read as zero. That is a limit
              of this sensor, not a fault.
            </p>
          </Step>

          <Step n="9" id="step-9" title="Set your tariff and budget">
            <p>
              Open <strong>Settings → Electricity tariff</strong> and copy the
              numbers from your latest electricity bill:
            </p>
            <ul className="plain">
              <li>
                <strong>Slabs:</strong> the unit limits and the price per unit
                for each. The starting numbers are only examples.
              </li>
              <li>
                <strong>Fixed monthly charge</strong> and the{" "}
                <strong>day your billing cycle starts</strong>.
              </li>
              <li>
                Your <strong>time zone</strong>, and an optional{" "}
                <strong>monthly budget</strong>.
              </li>
            </ul>
            <p>
              Without your real tariff the cost figures will be wrong. With it,
              the bill prediction and the tariff ladder become useful.
            </p>
          </Step>

          <Step n="10" id="step-10" title="What to expect, and when">
            <div className="table-wrap">
              <table className="guide-table">
                <thead>
                  <tr>
                    <th scope="col">When</th>
                    <th scope="col">What appears</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Right away</td>
                    <td>
                      Live power, voltage, current, frequency and power factor.
                      Voltage alerts.
                    </td>
                  </tr>
                  <tr>
                    <td>After about 6 hours</td>
                    <td>A first bill estimate with a wide range</td>
                  </tr>
                  <tr>
                    <td>After about a day</td>
                    <td>Your always-on load</td>
                  </tr>
                  <tr>
                    <td>After about 2 weeks</td>
                    <td>
                      A sharper bill estimate that knows weekdays from weekends
                    </td>
                  </tr>
                  <tr>
                    <td>After 21 days</td>
                    <td>
                      The AI starts warning you about unusual use. Until then
                      the dashboard shows how many of the 21 days it has
                      collected.
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p>
              The <strong>Analysis</strong> page then shows when you use power,
              what it costs, and how healthy your supply is.
            </p>
          </Step>

          <section id="help" className="block">
            <h2>Problems and questions</h2>
            <div className="guide-actions">
              <a className="btn btn-inline" href={PROBLEM_URL}>
                Report a problem on GitHub
              </a>
              <a className="btn btn-inline btn-light" href={REQUEST_URL}>
                Request a device
              </a>
            </div>
            <p className="soft">
              Contact the owner through GitHub if you need a device ID and key,
              lost your key, see “already linked to an account” for a device
              that should be yours, or are stuck on any step. Please keep
              passwords, keys and Wi-Fi details out of public posts.
              {OWNER_EMAIL && (
                <>
                  {" "}
                  For private details, write to{" "}
                  <a href={`mailto:${OWNER_EMAIL}`}>{OWNER_EMAIL}</a>.
                </>
              )}
            </p>

            <h3>Common problems</h3>
            <details>
              <summary>The Serial Monitor never says “Wi-Fi connected”</summary>
              <p>
                The ESP32 only works with 2.4 GHz Wi-Fi. Check the name and
                password in <code>secrets.h</code> (they are case-sensitive). To
                test, turn on your phone’s hotspot, set it to 2.4 GHz, and use
                its name and password instead.
              </p>
            </details>
            <details>
              <summary>It says “failed: 401” or “failed: 403”</summary>
              <p>
                The device ID or key is wrong. Copy them again exactly as the
                owner sent them, and rebuild <code>secrets.h</code> with the
                generator.
              </p>
            </details>
            <details>
              <summary>It says “failed: -1”</summary>
              <p>
                The ESP32 reached your Wi-Fi but not the internet, or the
                connection dropped. Check that other devices on the same Wi-Fi
                can open websites. It retries by itself.
              </p>
            </details>
            <details>
              <summary>
                The app says “That code is not valid, or the device is already
                linked”
              </summary>
              <p>
                Check the pairing code for typos. A code that works for one
                account can be used by up to five accounts, so if it still
                fails, the code may have been replaced. Ask the owner.
              </p>
            </details>
            <details>
              <summary>The dashboard says Offline</summary>
              <p>
                The ESP32 has no power, no Wi-Fi, or the wrong key. A device is
                shown as Offline when nothing has arrived for about a minute. If
                your Wi-Fi drops, the device keeps about 30 minutes of readings
                and sends them when it reconnects.
              </p>
            </details>
            <details>
              <summary>
                The Serial Monitor shows “received 0/25 bytes” (real sensor)
              </summary>
              <p>
                The PZEM is not answering. It only works when mains power is on.
                Check that the TX and RX wires are not swapped, that the 5 V and
                GND wires are firmly connected, and that the box is plugged into
                the wall.
              </p>
            </details>
            <details>
              <summary>Voltage is right but power reads zero</summary>
              <p>
                The CT ring must surround the live wire only, and the load must
                be more than a few watts. Try swapping the two CT wires or
                turning the ring around (box unplugged).
              </p>
            </details>
            <details>
              <summary>The upload fails</summary>
              <p>
                Hold the BOOT button while it says “Connecting…”, try another
                USB cable (it must carry data), and check the board and port
                under the Tools menu.
              </p>
            </details>

            <h3>Questions</h3>
            <details>
              <summary>Does it work with three-phase supply?</summary>
              <p>
                No. This build measures single-phase supply, which is what most
                homes have.
              </p>
            </details>
            <details>
              <summary>Does it control my appliances?</summary>
              <p>No. It only measures and reports.</p>
            </details>
            <details>
              <summary>How accurate is it?</summary>
              <p>
                The PZEM-004T is a low-cost hobby-grade module. Its listing
                claims class 1.0 accuracy, but it is not a certified utility
                meter, so do not use it to argue about your bill. It is good for
                seeing patterns and comparing things.
              </p>
            </details>
            <details>
              <summary>Who can see my data?</summary>
              <p>
                Other users cannot see your readings. They are kept in a
                database run by the project owner, so the owner can technically
                see them. WattWise is a portfolio project, not a commercial
                service, so do not put anything more sensitive than an email
                address into it.
              </p>
            </details>
            <details>
              <summary>Can my family see the same device?</summary>
              <p>
                Yes. Anyone who enters your pairing code under{" "}
                <strong>Add device</strong> can follow it, up to five other
                accounts. You can see them, remove them, or change the code
                under <strong>Settings → Sharing</strong>.
              </p>
            </details>
            <details>
              <summary>What does it cost to run?</summary>
              <p>
                Nothing. The service runs on free plans, and the ESP32 uses
                about as much power as a phone charger.
              </p>
            </details>
          </section>
        </main>
      </div>
    </div>
  );
}
