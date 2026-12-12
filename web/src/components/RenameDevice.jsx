import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";
import { useDevices } from "../devices/DeviceContext";

export default function RenameDevice() {
  const { user } = useAuth();
  const { device, reload } = useDevices();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    // refill the box when a different device is selected
    setName(device?.name ?? "");
    setSaved(false);
    setError("");
  }, [device?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!device || device.user_id !== user.id) return null; // owners only

  async function save(e) {
    e.preventDefault();
    const next = name.trim();
    if (next.length < 1 || next.length > 40)
      return setError("Use 1 to 40 characters.");
    setBusy(true);
    setError("");
    setSaved(false);
    const { data, error } = await supabase
      .from("devices")
      .update({ name: next })
      .eq("id", device.id)
      .select("id");
    setBusy(false);
    if (error) return setError(error.message);
    if (!data?.length)
      return setError("Only the owner can rename this device.");
    await reload();
    setSaved(true);
  }

  return (
    <section className="sharing">
      <h2>Device name</h2>
      <form onSubmit={save}>
        <div className="field">
          <label htmlFor="device-name">Name</label>
          <input
            id="device-name"
            value={name}
            maxLength={40}
            onChange={(e) => {
              setName(e.target.value);
              setSaved(false);
            }}
          />
        </div>
        <p className="soft">
          Everyone linked to this device sees the new name.
        </p>
        {error && (
          <p className="msg msg-error" role="alert">
            {error}
          </p>
        )}
        {saved && (
          <p className="msg msg-notice" role="status">
            Name saved.
          </p>
        )}
        <button
          className="btn btn-inline"
          disabled={busy || name.trim() === device.name}
        >
          {busy ? "Saving…" : "Save name"}
        </button>
      </form>
    </section>
  );
}
