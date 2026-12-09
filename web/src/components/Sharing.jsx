import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";
import { useDevices } from "../devices/DeviceContext";

export default function Sharing() {
  const { user } = useAuth();
  const { device, reload } = useDevices();
  const [code, setCode] = useState("");
  const [members, setMembers] = useState([]);
  const [error, setError] = useState("");
  const [confirmNew, setConfirmNew] = useState(false);
  const [copied, setCopied] = useState(false);

  const deviceId = device?.id;
  const isOwner = !!device && device.user_id === user.id;

  const load = useCallback(async () => {
    if (!deviceId || !isOwner) return;
    const [c, m] = await Promise.all([
      supabase.rpc("get_pairing_code", { p_device: deviceId }),
      supabase.rpc("list_device_members", { p_device: deviceId }),
    ]);
    if (c.error || m.error) setError((c.error || m.error).message);
    else {
      setError("");
      setCode(c.data);
      setMembers(m.data);
    }
  }, [deviceId, isOwner]);

  useEffect(() => {
    load();
  }, [load]);

  if (!device) return null;

  async function newCode() {
    const { data, error } = await supabase.rpc("rotate_pairing_code", {
      p_device: deviceId,
    });
    setConfirmNew(false);
    if (error) setError(error.message);
    else {
      setCode(data);
      setCopied(false);
    }
  }

  async function remove(userId) {
    const { error } = await supabase.rpc("remove_device_member", {
      p_device: deviceId,
      p_user: userId,
    });
    if (error) setError(error.message);
    else load();
  }

  async function leave() {
    const { error } = await supabase.rpc("remove_device_member", {
      p_device: deviceId,
      p_user: user.id,
    });
    if (error) setError(error.message);
    else reload();
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      /* clipboard blocked */
    }
  }

  return (
    <section className="sharing">
      <h2>Sharing: {device.name}</h2>
      {error && (
        <p className="msg msg-error" role="alert">
          {error}
        </p>
      )}

      {isOwner ? (
        <>
          <p className="soft">
            Anyone who enters this code under “Add device” can see this device’s
            data. Up to 5 other accounts can join.
          </p>
          <p className="code-row">
            <code className="code">{code || "…"}</code>
            <button className="textbtn" onClick={copy}>
              {copied ? "Copied" : "Copy"}
            </button>
          </p>

          {!confirmNew ? (
            <button className="textbtn" onClick={() => setConfirmNew(true)}>
              Create a new code
            </button>
          ) : (
            <p>
              The old code will stop working for new people. Accounts already
              linked keep access.{" "}
              <button className="textbtn" onClick={newCode}>
                Yes, create it
              </button>{" "}
              <button className="textbtn" onClick={() => setConfirmNew(false)}>
                Cancel
              </button>
            </p>
          )}

          <h3>Accounts with access</h3>
          <ul className="members">
            {members.map((m) => (
              <li key={m.member_id}>
                <span>
                  {m.email}
                  {m.member_role === "owner" ? " (owner)" : ""}
                </span>
                {m.member_role === "member" && (
                  <button
                    className="textbtn"
                    onClick={() => remove(m.member_id)}
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="soft">You are linked to this device by its owner.</p>
          <button className="textbtn" onClick={leave}>
            Leave this device
          </button>
        </>
      )}
    </section>
  );
}
