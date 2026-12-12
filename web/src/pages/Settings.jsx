import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../auth/AuthContext";
import Sharing from "../components/Sharing";
import ResetData from "../components/ResetData";
import RenameDevice from "../components/RenameDevice";

const ZONES = [
  "Asia/Kolkata",
  "Asia/Dhaka",
  "Asia/Kathmandu",
  "Asia/Colombo",
  "Asia/Dubai",
  "Europe/London",
  "America/New_York",
];
const num = (v) => (String(v).trim() === "" ? NaN : Number(v));

export default function Settings() {
  const { user } = useAuth();
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    supabase
      .from("tariffs")
      .select("*")
      .maybeSingle()
      .then(({ data, error }) => {
        if (error || !data) {
          setError(error?.message ?? "No tariff found for this account.");
          return;
        }
        const slabs = data.slabs ?? [];
        setForm({
          utility_name: data.utility_name ?? "",
          slabs: slabs
            .filter((s) => s.upto_units != null)
            .map((s) => ({ upto: String(s.upto_units), rate: String(s.rate) })),
          lastRate: String(slabs[slabs.length - 1]?.rate ?? ""),
          fixed_charge: String(data.fixed_charge ?? 0),
          monthly_budget:
            data.monthly_budget == null ? "" : String(data.monthly_budget),
          billing_day: String(data.billing_day),
          co2_kg_per_kwh: String(data.co2_kg_per_kwh),
          timezone: data.timezone,
        });
      });
  }, []);

  if (!form) {
    return (
      <>
        <h1>Settings</h1>
        {error ? (
          <p className="msg msg-error" role="alert">
            {error}
          </p>
        ) : (
          <p className="lead">Loading…</p>
        )}
      </>
    );
  }

  const set = (key) => (e) => {
    setSaved(false);
    setForm({ ...form, [key]: e.target.value });
  };
  const setSlab = (i, key, value) => {
    setSaved(false);
    setForm({
      ...form,
      slabs: form.slabs.map((s, j) => (j === i ? { ...s, [key]: value } : s)),
    });
  };
  const addSlab = () =>
    setForm({ ...form, slabs: [...form.slabs, { upto: "", rate: "" }] });
  const removeSlab = (i) =>
    setForm({ ...form, slabs: form.slabs.filter((_, j) => j !== i) });

  async function save(e) {
    e.preventDefault();
    setError("");
    setSaved(false);

    const rows = form.slabs.map((s) => ({
      upto_units: num(s.upto),
      rate: num(s.rate),
    }));
    for (let i = 0; i < rows.length; i++) {
      if (!(rows[i].upto_units > 0) || !(rows[i].rate >= 0)) {
        return setError(
          `Slab ${i + 1}: enter a unit limit above 0 and a rate of 0 or more.`,
        );
      }
      if (i > 0 && rows[i].upto_units <= rows[i - 1].upto_units) {
        return setError(
          "Slab limits must get larger from one row to the next.",
        );
      }
    }
    const lastRate = num(form.lastRate);
    if (!(lastRate >= 0))
      return setError("Enter a rate for units above the last slab.");
    const fixed = num(form.fixed_charge);
    const co2 = num(form.co2_kg_per_kwh);
    if (!(fixed >= 0) || !(co2 >= 0))
      return setError(
        "Fixed charge and CO₂ factor must be numbers of 0 or more.",
      );
    const budget =
      form.monthly_budget.trim() === "" ? null : num(form.monthly_budget);
    if (budget !== null && !(budget >= 0))
      return setError("Monthly budget must be a number of 0 or more.");

    setBusy(true);
    const { error } = await supabase
      .from("tariffs")
      .update({
        utility_name: form.utility_name.trim() || null,
        slabs: [...rows, { upto_units: null, rate: lastRate }],
        fixed_charge: fixed,
        monthly_budget: budget,
        billing_day: Number(form.billing_day),
        co2_kg_per_kwh: co2,
        timezone: form.timezone,
      })
      .eq("user_id", user.id);
    setBusy(false);
    if (error) setError(error.message);
    else setSaved(true);
  }

  const zones = ZONES.includes(form.timezone)
    ? ZONES
    : [form.timezone, ...ZONES];

  return (
    <>
      <h1>Settings</h1>
      <form onSubmit={save} className="narrow">
        <h2>Electricity tariff</h2>
        <p className="soft">
          The starting rates are placeholders. Copy your own from your latest
          electricity bill so the cost figures are right.
        </p>

        <div className="field">
          <label htmlFor="utility">Electricity provider (optional)</label>
          <input
            id="utility"
            value={form.utility_name}
            onChange={set("utility_name")}
          />
        </div>

        {form.slabs.map((s, i) => (
          <div className="slab" key={i}>
            <div className="field">
              <label htmlFor={`upto-${i}`}>Up to (units)</label>
              <input
                id={`upto-${i}`}
                inputMode="decimal"
                value={s.upto}
                onChange={(e) => setSlab(i, "upto", e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor={`rate-${i}`}>Rate (₹ per unit)</label>
              <input
                id={`rate-${i}`}
                inputMode="decimal"
                value={s.rate}
                onChange={(e) => setSlab(i, "rate", e.target.value)}
              />
            </div>
            <button
              type="button"
              className="textbtn slab-remove"
              onClick={() => removeSlab(i)}
            >
              Remove
            </button>
          </div>
        ))}

        <div className="slab">
          <div className="field">
            <label htmlFor="last">Above that (₹ per unit)</label>
            <input
              id="last"
              inputMode="decimal"
              value={form.lastRate}
              onChange={set("lastRate")}
            />
          </div>
        </div>
        <p>
          <button type="button" className="textbtn" onClick={addSlab}>
            Add a slab
          </button>
        </p>

        <div className="field">
          <label htmlFor="fixed">Fixed monthly charge (₹)</label>
          <input
            id="fixed"
            inputMode="decimal"
            value={form.fixed_charge}
            onChange={set("fixed_charge")}
          />
        </div>
        <div className="field">
          <label htmlFor="budget">Monthly budget (₹, optional)</label>
          <input
            id="budget"
            inputMode="decimal"
            value={form.monthly_budget}
            onChange={set("monthly_budget")}
          />
        </div>
        <div className="field">
          <label htmlFor="bday">Billing cycle starts on day</label>
          <select
            id="bday"
            value={form.billing_day}
            onChange={set("billing_day")}
          >
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="co2">CO₂ per unit (kg per kWh)</label>
          <input
            id="co2"
            inputMode="decimal"
            value={form.co2_kg_per_kwh}
            onChange={set("co2_kg_per_kwh")}
          />
        </div>
        <div className="field">
          <label htmlFor="tz">Time zone</label>
          <select id="tz" value={form.timezone} onChange={set("timezone")}>
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <p className="msg msg-error" role="alert">
            {error}
          </p>
        )}
        {saved && (
          <p className="msg msg-notice" role="status">
            Settings saved.
          </p>
        )}
        <button className="btn" disabled={busy}>
          {busy ? "Saving…" : "Save settings"}
        </button>
      </form>

      <RenameDevice />
      <Sharing />
      <ResetData />
      <h2 className="section-gap">Account</h2>
      <p className="soft">Signed in as {user.email}</p>
      <p>
        <Link to="/link">Add another device</Link>
      </p>
      <p>
        <button className="textbtn" onClick={() => supabase.auth.signOut()}>
          Log out
        </button>
      </p>
    </>
  );
}
