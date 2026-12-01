import argparse
import os
import sys
import traceback
from datetime import datetime, timedelta, timezone

import numpy as np
import requests

from wattwise_ml import prod

CFG = prod.Config(min_ml_days=float(os.environ.get("WW_MIN_ML_DAYS", "21")))
COOLDOWN = {"anomaly": timedelta(hours=3), "idle_load": timedelta(days=7)}
FORECAST_EVERY = timedelta(minutes=55)


class Api:
    """Minimal Supabase REST client using the service key (bypasses RLS, so keep it secret)."""

    def __init__(self, url, key):
        self.base = url.rstrip("/") + "/rest/v1"
        self.s = requests.Session()
        self.s.headers.update({"apikey": key, "Content-Type": "application/json"})
        if key.startswith("eyJ"):                       # legacy JWT-style keys also go in Authorization
            self.s.headers["Authorization"] = f"Bearer {key}"

    def select(self, table, **params):
        r = self.s.get(f"{self.base}/{table}", params=params, timeout=60)
        r.raise_for_status()
        return r.json()

    def insert(self, table, row):
        r = self.s.post(f"{self.base}/{table}", json=row, headers={"Prefer": "return=minimal"}, timeout=60)
        r.raise_for_status()

    def upsert(self, table, row, on_conflict):
        r = self.s.post(f"{self.base}/{table}", params={"on_conflict": on_conflict}, json=row,
                        headers={"Prefer": "resolution=merge-duplicates,return=minimal"}, timeout=60)
        r.raise_for_status()

    def rpc(self, fn, args):
        r = self.s.post(f"{self.base}/rpc/{fn}", json=args, timeout=120)
        r.raise_for_status()
        return r.json()


def rnd(v, d=1):
    return None if v is None else round(float(v), d)


def raise_alert(api, dev, kind, severity, msg, observed, expected_max, now, dry):
    since = (now - COOLDOWN[kind]).isoformat()
    recent = api.select("alerts", select="id", device_id=f"eq.{dev['id']}", type=f"eq.{kind}",
                        created_at=f"gte.{since}", limit=1)
    if recent:
        print(f"  [{dev['name']}] {kind} alert suppressed (cooldown)")
        return
    row = {"device_id": dev["id"], "user_id": dev["user_id"], "type": kind, "severity": severity,
           "message": msg, "observed_value": rnd(observed), "expected_max": rnd(expected_max)}
    print(f"  [{dev['name']}] ALERT ({severity}): {msg}")
    if not dry:
        api.insert("alerts", row)


def process(api, dev, tariff, now, dry):
    end = prod.floor15(now - timedelta(minutes=5))          # only windows that are complete
    start = end - timedelta(days=CFG.lookback_days)
    res = api.rpc("worker_power", {"p_device": dev["id"], "p_from": start.isoformat(), "p_to": end.isoformat()})
    power = np.array(res["values"], dtype=float)            # None -> NaN (gap)
    if len(power) == 0 or not np.isfinite(power).any():
        print(f"  [{dev['name']}] no minute data yet")
        return

    r = prod.analyse(power, start, tariff, now, CFG)
    print(f"  [{dev['name']}] days={r['days_of_data']} detector={r['detector']} info={r['info']} "
          f"always_on={rnd(r['always_on_w'])} W")

    for inc in r["incidents"]:
        raise_alert(api, dev, "anomaly", inc["severity"], inc["message"], inc["observed"], inc["normal"], now, dry)
    if r["idle_message"]:
        raise_alert(api, dev, "idle_load", "warning", r["idle_message"], r["always_on_w"], r["always_on_prev_w"], now, dry)

    fc = r["forecast"]
    if fc:
        print(f"  [{dev['name']}] forecast: {fc['units_forecast']:.0f} units, "
              f"Rs {fc['amount_forecast']:.0f} (range {fc['amount_low']:.0f} to {fc['amount_high']:.0f})")
    else:
        print(f"  [{dev['name']}] forecast: not enough data yet")

    if dry:
        return
    api.upsert("device_insights", {
        "device_id": dev["id"], "detector": r["detector"], "days_of_data": r["days_of_data"],
        "learning_days_needed": int(CFG.min_ml_days), "always_on_w": rnd(r["always_on_w"]),
        "always_on_prev_w": rnd(r["always_on_prev_w"]), "updated_at": now.isoformat(),
    }, on_conflict="device_id")

    if fc:
        last = api.select("bill_predictions", select="generated_at", device_id=f"eq.{dev['id']}",
                          order="generated_at.desc", limit=1)
        fresh = last and datetime.fromisoformat(last[0]["generated_at"]) > now - FORECAST_EVERY
        if not fresh:
            api.insert("bill_predictions", {
                "device_id": dev["id"], "units_so_far": rnd(fc["units_so_far"], 3),
                "units_forecast": rnd(fc["units_forecast"], 3), "units_low": rnd(fc["units_low"], 3),
                "units_high": rnd(fc["units_high"], 3), "amount_forecast": rnd(fc["amount_forecast"], 2),
                "amount_low": rnd(fc["amount_low"], 2), "amount_high": rnd(fc["amount_high"], 2),
                "days_of_data": fc["days_of_data"], "cycle_start": fc["cycle_start"],
                "model_version": fc["model_version"],
            })


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true", help="analyse and print, but write nothing")
    args = ap.parse_args()

    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    if not url or not key:
        sys.exit("Set SUPABASE_URL and SUPABASE_SERVICE_KEY first.")

    api = Api(url, key)
    now = datetime.now(timezone.utc)
    devices = api.select("devices", select="id,name,user_id", user_id="not.is.null")
    tariffs = {t["user_id"]: t for t in api.select("tariffs", select="*")}
    print(f"{now:%Y-%m-%d %H:%M} UTC: {len(devices)} claimed device(s){' [dry run]' if args.dry_run else ''}")

    failures = 0
    for dev in devices:
        try:
            process(api, dev, tariffs.get(dev["user_id"], {}), now, args.dry_run)
        except Exception:                      # one broken device must not stop the others
            failures += 1
            traceback.print_exc()
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()