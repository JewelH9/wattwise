export function billFor(units, slabs, fixedCharge = 0) {
  let prev = 0;
  let total = 0;
  for (const s of slabs ?? []) {
    const cap = s.upto_units == null ? Infinity : Number(s.upto_units);
    total += Math.max(0, Math.min(units, cap) - prev) * Number(s.rate);
    if (units <= cap) break;
    prev = cap;
  }
  return total + Number(fixedCharge || 0);
}

export const rupees = (n) =>
  "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 0 });

export function ago(ts, now) {
  if (!ts) return "never";
  const s = Math.max(0, Math.round((now - new Date(ts).getTime()) / 1000));
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export const fmtTime = (ts) =>
  new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
export const fmtDay = (ts) =>
  new Date(ts).toLocaleDateString([], { day: "numeric", month: "short" });
export const fmtStamp = (ts) =>
  new Date(ts).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

export function marginalRate(units, slabs) {
  for (const s of slabs ?? []) {
    if (s.upto_units == null || units < Number(s.upto_units))
      return Number(s.rate);
  }
  return 0;
}

export function powerFactor(r) {
  if (!r || r.power_w < 3) return null;
  if (r.power_factor != null && r.power_factor > 0) return r.power_factor;
  const apparent = r.voltage_v * r.current_a;
  return apparent > 0 ? Math.min(1, r.power_w / apparent) : null;
}
