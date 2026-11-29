const { SUPABASE_URL, SUPABASE_KEY, DEVICE_ID, DEVICE_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_KEY || !DEVICE_ID || !DEVICE_KEY) {
  console.error(
    "Missing values. Copy tools/.env.example to tools/.env and fill it in.",
  );
  process.exit(1);
}

const TZ_OFFSET = 19800; // IST = UTC+5:30
const INTERVAL_S = 10; // live sampling interval
const BACKFILL_STEP_S = 60; // history is sampled coarser to keep the database small

const args = process.argv.slice(2);
const flag = args.indexOf("--backfill-days");
const backfillDays = flag >= 0 ? Number(args[flag + 1]) : 0;
if (!(backfillDays >= 0 && backfillDays <= 6)) {
  // the server rejects data older than 7 days
  console.error("--backfill-days must be between 0 and 6");
  process.exit(1);
}

let energyKwh = 0;
let fault = false;
let sag = false;

const round = (x, d) => Number(x.toFixed(d));
const noise = (pct) => 1 + (Math.random() * 2 - 1) * pct;

function model(tsSec, extraW = 0, sagOn = false) {
  const s = tsSec + TZ_OFFSET;
  const hour = Math.floor((s % 86400) / 3600);
  let p = 5; // standby
  if (s % 2700 < 900) p += 150; // fridge
  if (hour >= 10 && hour < 22) p += 60; // fan
  if (hour >= 18 && hour < 23) p += 40; // lights
  const acWindow = (hour >= 13 && hour < 16) || hour >= 22 || hour < 6;
  if (acWindow && s % 1800 < 1200) p += 1500; // AC compressor
  p = (p + extraW) * noise(0.03);
  const v =
    (sagOn ? 180 : 230 + 3 * Math.sin(s / 573)) + (Math.random() - 0.5) * 1.6;
  return { p, v, i: p / (v * 0.9) };
}

function makeReading(tsSec, stepS, extraW = 0, sagOn = false) {
  const m = model(tsSec, extraW, sagOn);
  energyKwh += (m.p * stepS) / 3.6e6;
  return {
    ts: new Date(tsSec * 1000).toISOString().replace(/\.\d+Z$/, "Z"),
    v: round(m.v, 1),
    i: round(m.i, 2),
    p: round(m.p, 1),
    e: round(energyKwh, 4),
  };
}

async function ingest(readings) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/ingest_readings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY },
    body: JSON.stringify({
      p_device_id: DEVICE_ID,
      p_device_key: DEVICE_KEY,
      p_readings: readings,
    }),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}

async function backfill(days) {
  const end = Math.floor(Date.now() / 1000) - 120;
  let t = end - days * 86400;
  let batch = [];
  let total = 0;
  console.log(`Backfilling ${days} day(s)...`);
  while (t <= end) {
    batch.push(makeReading(t, BACKFILL_STEP_S));
    t += BACKFILL_STEP_S;
    if (batch.length === 100) {
      // the server accepts at most 100 per call
      await ingest(batch);
      total += batch.length;
      batch = [];
      process.stdout.write(`\r  ${total} readings sent`);
    }
  }
  if (batch.length) {
    await ingest(batch);
    total += batch.length;
  }
  console.log(`\r  ${total} readings sent. Done.`);
}

async function tick() {
  const reading = makeReading(
    Math.floor(Date.now() / 1000),
    INTERVAL_S,
    fault ? 1500 : 0,
    sag,
  );
  try {
    const r = await ingest([reading]);
    console.log(
      `${reading.ts}  P=${reading.p} W  V=${reading.v}  ->  inserted ${r.inserted}`,
    );
  } catch (e) {
    console.error("send failed:", e.message);
  }
}

if (process.stdin.isTTY) {
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (k) => {
    if (k === "q" || k === "\u0003") process.exit(0);
    if (k === "f") {
      fault = !fault;
      console.log(`>> fault load ${fault ? "ON (+1500 W)" : "off"}`);
    }
    if (k === "s") {
      sag = !sag;
      console.log(`>> voltage sag ${sag ? "ON (~180 V)" : "off"}`);
    }
  });
}

if (backfillDays > 0) await backfill(backfillDays);
console.log("Live mode. Keys: f = fault, s = sag, q = quit");
setInterval(tick, INTERVAL_S * 1000);
tick();
