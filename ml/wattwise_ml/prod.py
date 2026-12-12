from __future__ import annotations

import math
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier

from .features import BASE, window_features
from .learned import NOT_MONOTONE, SlotProfile, feature_matrix, inject_training_faults
from .simulate import MIN_PER_DAY, WIN, WIN_PER_DAY


@dataclass
class Config:
    min_ml_days: float = 21.0       # learning period: no ML alerts before this much data
    lookback_days: int = 42         # history the worker reads each run
    cal_days: int = 14              # most recent days used to set the alert threshold
    score_windows: int = 8          # windows re-checked every run (8 x 15 min = 2 hours)
    alarm_quantile: float = 0.997   # model alert: top 0.3% of normal calibration windows
    rule_quantile: float = 0.999    # simple "very high power" safety rule
    merge_gap: int = 2              # flagged windows this close together are one incident
    min_cal_windows: int = 300


# ---------------------------------------------------------------- time helpers
def floor15(dt: datetime) -> datetime:
    return dt.replace(minute=dt.minute - dt.minute % 15, second=0, microsecond=0)


def window_labels(start_utc: datetime, n_win: int, tz_name: str):
    """Local time-of-day slot (0..95) and weekend flag for every 15-minute window."""
    idx = pd.date_range(start_utc, periods=n_win, freq="15min").tz_convert(tz_name)
    tod = np.asarray(idx.hour * 4 + idx.minute // 15)
    weekend = np.asarray(idx.dayofweek >= 5).astype(int)
    return tod, weekend


def merge_flags(flags, gap):
    out = []
    for i in np.flatnonzero(flags):
        if out and i - out[-1][1] <= gap:
            out[-1][1] = int(i)
        else:
            out.append([int(i), int(i)])
    return out


# ---------------------------------------------------------------- the model
class ProductionGBM:
    """The fault-injection model from the experiment, made safe for real data with gaps.
    Windows with missing data are skipped, and time-of-day comes from the home's local clock."""

    def __init__(self, seed=0, copies=6):
        self.seed, self.copies = seed, copies

    def fit(self, power, tod, weekend):
        rng = np.random.default_rng(self.seed + 1000)
        clean = window_features(power, tod, weekend)
        ok = clean[BASE].notna().all(axis=1).to_numpy()
        self.profile = SlotProfile().fit(clean[ok])          # "normal" comes from clean history only

        X = [feature_matrix(clean[ok], self.profile)]
        y = [np.zeros(int(ok.sum()), dtype=bool)]
        n_faults = max(10, int(np.isfinite(power).sum() // MIN_PER_DAY))
        end = (np.arange(len(clean)) + 1) * WIN - 1
        for _ in range(self.copies):
            faulty, active = inject_training_faults(power, rng, n_faults)
            f = window_features(faulty, tod, weekend)
            ok_f = f[BASE].notna().all(axis=1).to_numpy()
            recent = pd.Series(active).rolling(60, min_periods=1).sum().to_numpy()
            X.append(feature_matrix(f[ok_f], self.profile))
            y.append(recent[end][ok_f] >= 15)

        X = pd.concat(X, ignore_index=True)
        y = np.concatenate(y)
        mono = [0 if c in NOT_MONOTONE else 1 for c in X.columns]
        self.model = HistGradientBoostingClassifier(
            max_iter=200, learning_rate=0.06, max_depth=4, min_samples_leaf=30,
            l2_regularization=1.0, monotonic_cst=mono, early_stopping=False, random_state=self.seed,
        )
        self.model.fit(X, y)
        return self

    def score(self, f):
        return self.model.decision_function(feature_matrix(f, self.profile))


# ---------------------------------------------------------------- explaining alerts
def explain(profile, row, we, t):
    """Which signal is furthest outside this slot's normal range? Used to write a plain message."""
    best, best_ratio = None, -1e18
    for col, kind in (("base60", "stuck"), ("peak15", "burst"), ("mean60", "heavy")):
        q50, q95 = profile.q50[col][we, t], profile.q95[col][we, t]
        ratio = (row[col] - q95) / max(q95 - q50, 30.0)
        if ratio > best_ratio:
            best, best_ratio = (kind, float(row[col]), float(q95)), ratio
    return best


def message(kind, observed, normal):
    if kind == "stuck":
        return (f"Your power has stayed above {observed:.0f} W for the past hour. At this time it "
                f"normally drops to {normal:.0f} W or less, so something may have been left on.")
    if kind == "burst":
        return (f"A burst of {observed:.0f} W is unusual for this time of day. "
                f"Your normal peak here is about {normal:.0f} W.")
    return (f"Your average use over the last hour was {observed:.0f} W, "
            f"well above the usual {normal:.0f} W for this time.")


def detect(power, tod, weekend, cfg: Config):
    """Train on older history, set thresholds on the most recent normal days, then check the latest windows."""
    n_win = len(power) // WIN
    F = window_features(power, tod, weekend)
    valid = F[BASE].notna().all(axis=1).to_numpy()

    score_lo = n_win - cfg.score_windows
    cal_lo = score_lo - cfg.cal_days * WIN_PER_DAY
    if cal_lo < 7 * WIN_PER_DAY or valid[:cal_lo].sum() < 7 * WIN_PER_DAY // 2:
        return [], {"skipped": "not enough usable history"}

    gbm = ProductionGBM().fit(power[: cal_lo * WIN], tod[:cal_lo], weekend[:cal_lo])

    scores = np.full(n_win, np.nan)
    idx = np.flatnonzero(valid[cal_lo:]) + cal_lo
    scores[idx] = gbm.score(F.iloc[idx])

    cal = scores[cal_lo:score_lo]
    cal = cal[~np.isnan(cal)]
    mean15 = F["mean15"].to_numpy()
    cal_mean = mean15[cal_lo:score_lo]
    cal_mean = cal_mean[~np.isnan(cal_mean)]
    if len(cal) < cfg.min_cal_windows:
        return [], {"skipped": "not enough calibration data"}

    thr = float(np.quantile(cal, cfg.alarm_quantile))
    thr_rule = float(np.quantile(cal_mean, cfg.rule_quantile))

    model_flag = np.zeros(n_win, dtype=bool)
    rule_flag = np.zeros(n_win, dtype=bool)
    with np.errstate(invalid="ignore"):
        model_flag[score_lo:] = scores[score_lo:] > thr
        rule_flag[score_lo:] = mean15[score_lo:] > thr_rule

    incidents = []
    for _, k in merge_flags(model_flag | rule_flag, cfg.merge_gap):     # k = latest window of the incident
        if rule_flag[k]:
            incidents.append({
                "severity": "critical", "observed": float(mean15[k]), "normal": thr_rule,
                "message": (f"Very high power: {mean15[k]:.0f} W averaged over 15 minutes, "
                            "higher than almost any period in your history."),
            })
        else:
            kind, observed, normal = explain(gbm.profile, F.iloc[k], weekend[k], tod[k])
            incidents.append({
                "severity": "warning", "observed": observed, "normal": normal,
                "message": message(kind, observed, normal),
            })
    return incidents, {"threshold": round(thr, 3), "rule_threshold_w": round(thr_rule), "calibration_windows": len(cal)}


# ---------------------------------------------------------------- always-on (standby) load
def always_on(power, start_utc, tz_name):
    """The quietest hour of each full day, which is the load that never switches off.
    Returns (median of the last 7 days, median of the 21 days before that or None)."""
    idx = pd.date_range(start_utc, periods=len(power), freq="min").tz_convert(tz_name)
    quiet = pd.Series(power, index=idx).rolling(60, min_periods=45).mean()
    per_day = quiet.groupby(quiet.index.date).min().dropna().iloc[:-1]      # drop today (incomplete)
    if len(per_day) < 1:
        return None, None
    recent = float(per_day.iloc[-7:].median())
    earlier = per_day.iloc[-28:-7]
    return recent, (float(earlier.median()) if len(earlier) >= 7 else None)


def idle_rise_message(recent, prev):
    if recent is None or prev is None:
        return None
    if recent >= 1.4 * prev and recent - prev >= 40:
        return (f"Your always-on load has risen from about {prev:.0f} W to {recent:.0f} W. "
                "Something that should switch off may be staying on.")
    return None


# ---------------------------------------------------------------- bill forecast
def bill_for(units, slabs, fixed=0.0):
    """Same slab logic as the app: upto_units is the cumulative upper limit, null means 'everything above'."""
    prev, total = 0.0, 0.0
    for s in slabs or []:
        cap = math.inf if s.get("upto_units") is None else float(s["upto_units"])
        total += max(0.0, min(units, cap) - prev) * float(s["rate"])
        if units <= cap:
            break
        prev = cap
    return total + float(fixed or 0)


def cycle_bounds(now_utc, tz_name, billing_day):
    tz = ZoneInfo(tz_name)
    local = now_utc.astimezone(tz)
    y, m = local.year, local.month
    start = datetime(y, m, billing_day, tzinfo=tz)
    if start > local:
        y, m = (y - 1, 12) if m == 1 else (y, m - 1)
        start = datetime(y, m, billing_day, tzinfo=tz)
    ny, nm = (y + 1, 1) if m == 12 else (y, m + 1)
    return start, datetime(ny, nm, billing_day, tzinfo=tz)


MIN_DAY_MINUTES = 360         # a day counts once it has 6 hours of readings
MIN_FORECAST_MINUTES = 360    # first forecast after 6 hours of data in total


def forecast_bill(power, start_utc, tariff, now_utc):
    """Units so far + expected usage for the rest of the cycle.
    A day with gaps is scaled up to a full day at its own average power. With under 2 weeks of data it
    uses the plain daily average, after that separate weekday and weekend averages. The range is wide
    early on and narrows as data accumulates."""
    tz_name = tariff.get("timezone") or "Asia/Kolkata"
    idx = pd.date_range(start_utc, periods=len(power), freq="min").tz_convert(tz_name)
    s = pd.Series(power, index=idx)
    days = idx.date
    kwh = (s / 60000.0).groupby(days).sum()          # one minute of watts -> kWh; gaps add nothing
    cover = s.notna().groupby(days).sum()            # minutes with a reading, per day

    if int(s.notna().sum()) < MIN_FORECAST_MINUTES:
        return None                                  # under 6 hours of data in total

    today = now_utc.astimezone(ZoneInfo(tz_name)).date()
    cycle_start, cycle_end = cycle_bounds(now_utc, tz_name, int(tariff.get("billing_day") or 1))

    day_total = {d: float(kwh[d]) * MIN_PER_DAY / float(cover[d])
                 for d in kwh.index if cover[d] >= MIN_DAY_MINUTES}
    base = {d: v for d, v in day_total.items() if d < today} or day_total
    if not base:                                     # data is thinly spread over several days
        base = {today: float(s.mean()) * 24 / 1000.0}

    recent_days = sorted(base)[-28:]
    vals = np.array([base[d] for d in recent_days])
    weekdays = [base[d] for d in recent_days if d.weekday() < 5]
    weekends = [base[d] for d in recent_days if d.weekday() >= 5]
    use_dow = len(recent_days) >= 14 and len(weekdays) >= 5 and len(weekends) >= 2

    def expected(d):
        if use_dow:
            return float(np.mean(weekdays if d.weekday() < 5 else weekends))
        return float(vals.mean())

    so_far = sum(float(v) for d, v in kwh.items() if cycle_start.date() <= d <= today)
    today_used = float(kwh.get(today, 0.0))
    remaining_today = max(0.0, expected(today) - today_used)
    n_future = (cycle_end.date() - today).days - 1
    future = sum(expected(today + timedelta(days=i)) for i in range(1, n_future + 1))
    units = so_far + remaining_today + future

    std = float(vals.std(ddof=1)) if len(vals) >= 2 else 0.0
    std = max(std, (0.25 if len(vals) < 3 else 0.12) * float(vals.mean()))   # never claim more certainty than the data has
    frac_today = remaining_today / expected(today) if expected(today) > 0 else 0.0
    sigma = std * math.sqrt(max(n_future + frac_today, 0.0))
    lo, hi = max(so_far, units - 1.2816 * sigma), units + 1.2816 * sigma      # ~80% range

    slabs, fixed = tariff.get("slabs") or [], tariff.get("fixed_charge") or 0
    return {
        "units_so_far": so_far, "units_forecast": units, "units_low": lo, "units_high": hi,
        "amount_forecast": bill_for(units, slabs, fixed),
        "amount_low": bill_for(lo, slabs, fixed), "amount_high": bill_for(hi, slabs, fixed),
        "days_of_data": max(1, len(recent_days)),
        "cycle_start": cycle_start.astimezone(timezone.utc).isoformat(),
        "model_version": "dow-mean-v2" if use_dow else "run-rate-v2",
    }


# ---------------------------------------------------------------- everything for one device
def analyse(power, start_utc, tariff, now_utc, cfg: Config):
    tz_name = tariff.get("timezone") or "Asia/Kolkata"
    n_win = len(power) // WIN
    power = np.asarray(power[: n_win * WIN], dtype=float)
    days = float(np.isfinite(power).sum()) / MIN_PER_DAY

    out = {"days_of_data": round(days, 1), "detector": "learning", "incidents": [], "info": {}}
    out["forecast"] = forecast_bill(power, start_utc, tariff, now_utc)
    out["always_on_w"], out["always_on_prev_w"] = always_on(power, start_utc, tz_name)
    out["idle_message"] = idle_rise_message(out["always_on_w"], out["always_on_prev_w"])

    if days >= cfg.min_ml_days:
        tod, weekend = window_labels(start_utc, n_win, tz_name)
        out["incidents"], out["info"] = detect(power, tod, weekend, cfg)
        out["detector"] = "ml" if "skipped" not in out["info"] else "learning"
    return out