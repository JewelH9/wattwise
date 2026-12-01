import argparse
import os
import sys
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
import requests

from wattwise_ml.simulate import add_sensor_noise, make_normal

ap = argparse.ArgumentParser()
ap.add_argument("--device", required=True)
ap.add_argument("--days", type=int, default=42)
ap.add_argument("--tz", default="Asia/Kolkata")
ap.add_argument("--seed", type=int, default=7)
args = ap.parse_args()

url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
if not url or not key:
    sys.exit("Set SUPABASE_URL and SUPABASE_SERVICE_KEY first.")

tz = ZoneInfo(args.tz)
now_local = datetime.now(tz)
today0 = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
start = today0 - timedelta(days=args.days)
start -= timedelta(days=start.weekday())            # the generator assumes day 0 is a Monday
n_days = (today0 - start).days + 1                  # include today
minutes_until_now = int((now_local - start).total_seconds() // 60)

rng = np.random.default_rng(args.seed)
total, _, _ = make_normal(n_days, rng)
power = add_sensor_noise(total, rng)[:minutes_until_now]

base = start.astimezone(timezone.utc)               # assumes a fixed UTC offset (true for India)
rows = []
for k, w in enumerate(power):
    w = round(float(w), 1)
    rows.append({"device_id": args.device, "minute_start": (base + timedelta(minutes=k)).isoformat(),
                 "avg_power_w": w, "max_power_w": w, "min_power_w": w,
                 "avg_voltage_v": 230.0, "sample_count": 6})

headers = {"apikey": key, "Content-Type": "application/json",
           "Prefer": "resolution=merge-duplicates,return=minimal"}
if key.startswith("eyJ"):
    headers["Authorization"] = f"Bearer {key}"

for i in range(0, len(rows), 1000):
    r = requests.post(f"{url.rstrip('/')}/rest/v1/readings_minute",
                      params={"on_conflict": "device_id,minute_start"},
                      headers=headers, json=rows[i:i + 1000], timeout=120)
    r.raise_for_status()
    print(f"\r{min(i + 1000, len(rows))}/{len(rows)} minutes written", end="")
print("\nDone.")