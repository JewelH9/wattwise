import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";
import { useDevices } from "../devices/DeviceContext";

export default function ResetData() {
  const { user } = useAuth();
  const { device } = useDevices();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!device || device.user_id !== user.id) return null; // owners only

  const matches =
    typed.trim().toLowerCase() === device.name.trim().toLowerCase();

  async function reset() {
    setBusy(true);
    setError("");
    const { error } = await supabase.rpc("reset_device_data", {
      p_device: device.id,
    });
    setBusy(false);
    if (error) return setError(error.message);
    setOpen(false);
    setTyped("");
    navigate("/"); // the dashboard reloads from zero
  }

  return (
    <section className="danger-zone">
      <h2>Start from zero</h2>
      <p className="soft">
        Deletes this device’s readings, history, alerts and everything WattWise
        learned about your home, so the counter and charts begin again at 0.
        Your account, tariff settings and the device link stay.{" "}
        <strong>This cannot be undone.</strong> Anyone linked to this device
        will see it start from zero too.
      </p>

      {!open ? (
        <button className="btn btn-danger" onClick={() => setOpen(true)}>
          Delete data and start from zero…
        </button>
      ) : (
        <>
          <div className="field">
            <label htmlFor="confirm-name">
              Type the device name “{device.name}” to confirm
            </label>
            <input
              id="confirm-name"
              value={typed}
              autoComplete="off"
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          {error && (
            <p className="msg msg-error" role="alert">
              {error}
            </p>
          )}
          <button
            className="btn btn-danger"
            disabled={!matches || busy}
            onClick={reset}
          >
            {busy ? "Deleting…" : "Delete everything for this device"}
          </button>
          <p>
            <button
              className="textbtn"
              onClick={() => {
                setOpen(false);
                setTyped("");
                setError("");
              }}
            >
              Cancel
            </button>
          </p>
        </>
      )}
    </section>
  );
}
