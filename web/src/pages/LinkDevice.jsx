import { useDevices } from "../devices/DeviceContext";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";

export default function LinkDevice() {
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { data, error } = await supabase.rpc("claim_device", {
      p_pairing_code: code,
      p_name: name || null,
    });
    setBusy(false);
    if (error) return setError(error.message);
    if (!data?.ok) {
      return setError(
        {
          invalid_code: "That code is not valid. Check it and try again.",
          too_many_attempts:
            "Too many wrong codes. Please wait 15 minutes and try again.",
          device_full:
            "This device already has the maximum number of linked accounts.",
        }[data?.error] ?? "Could not link the device.",
      );
    }
    await reload();
    selectDevice(data.device_id);
    navigate("/");
  }

  return (
    <>
      <h1>Add a device</h1>
      <p className="lead">
        Enter the pairing code that came with your WattWise device.
      </p>
      <p className="soft">
        No code yet? <Link to="/guide">Read the setup guide</Link>.
      </p>
      <form onSubmit={handleSubmit} className="narrow">
        <div className="field">
          <label htmlFor="code">Pairing code</label>
          <input
            id="code"
            required
            placeholder="WW-XXXX-XXXX"
            value={code}
            autoCapitalize="characters"
            autoComplete="off"
            onChange={(e) => setCode(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="devname">Device name (optional)</label>
          <input
            id="devname"
            placeholder="Living room"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {error && (
          <p className="msg msg-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn" disabled={busy}>
          {busy ? "Linking…" : "Link device"}
        </button>
      </form>
    </>
  );
}
