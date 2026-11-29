import { useDevices } from "../devices/DeviceContext";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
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
    if (error) {
      setError(
        error.message.includes("invalid or already claimed")
          ? "That code is not valid, or the device is already linked to an account."
          : error.message,
      );
    } else {
      await reload();
      selectDevice(data); // claim_device returns the new device id
      navigate("/");
    }
  }

  return (
    <>
      <h1>Add a device</h1>
      <p className="lead">
        Enter the pairing code that came with your WattWise device.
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
