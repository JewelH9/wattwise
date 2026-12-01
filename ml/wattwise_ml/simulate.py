"""Synthetic household power data with labelled faults.

1-minute resolution, local time, starting on a Monday at 00:00.
Normal life is deliberately messy (random appliance use, weather-driven AC,
weekend habits) so detectors cannot win just by memorising a fixed pattern.
"""
import numpy as np
import pandas as pd

MIN_PER_DAY = 1440
WIN = 15                      # detection window length in minutes
WIN_PER_DAY = MIN_PER_DAY // WIN

# Normal, one-off appliance use: (name, watts, minutes)
APPLIANCES = [
    ("kettle", 1500, 4), ("microwave", 1200, 5), ("mixer", 400, 3),
    ("iron", 1000, 20), ("induction", 1800, 15), ("washer", 500, 45), ("tv", 120, 120),
]

FAULT_TYPES = ["left_on", "night_surge", "fridge_fault"]


def _hour_weights(weekend):
    w = np.full(24, 0.15)
    w[6:10] = 2.0
    w[10:17] = 1.5 if weekend else 0.5
    w[17:23] = 2.5
    return w / w.sum()


def make_normal(n_days, rng):
    """Return (total, ac, fridge) power arrays in watts, one value per minute."""
    n = n_days * MIN_PER_DAY
    total, ac_all, fridge_all = np.zeros(n), np.zeros(n), np.zeros(n)
    m = np.arange(MIN_PER_DAY)
    hour = m // 60

    for d in range(n_days):
        lo, hi = d * MIN_PER_DAY, (d + 1) * MIN_PER_DAY
        weekend = (d % 7) >= 5
        heat = float(np.clip(rng.normal(1.0, 0.25), 0.3, 1.6))   # weather: drives AC use

        p = np.full(MIN_PER_DAY, 5.0 + rng.normal(0, 1.0))        # standby

        fridge = 150.0 * (((m + rng.integers(0, 45)) % 45) < 15)  # compressor cycles, phase drifts daily
        p += fridge

        fan_hours = np.arange(10, 23) if weekend else np.array([6, 7, 18, 19, 20, 21, 22])
        p += 60.0 * np.isin(hour, fan_hours)
        light_hours = np.arange(18, 23) if weekend else np.array([6, 7, 18, 19, 20, 21, 22])
        p += 60.0 * np.isin(hour, light_hours)

        window = np.zeros(MIN_PER_DAY, dtype=bool)
        if heat > 0.5:
            window |= (hour >= 22) | (hour < 6)
        if weekend or heat > 1.1:
            window |= (hour >= 13) & (hour < 17)
        on_min = int(np.clip(round(20 * heat), 5, 28))
        ac = 1500.0 * (window & (((m + rng.integers(0, 30)) % 30) < on_min))
        p += ac

        for _ in range(rng.poisson(7 if weekend else 4)):          # normal one-off appliance use
            _, watts, mins = APPLIANCES[rng.integers(len(APPLIANCES))]
            start = int(rng.choice(24, p=_hour_weights(weekend))) * 60 + int(rng.integers(0, 60))
            p[start:start + mins] += watts * rng.uniform(0.85, 1.15)

        total[lo:hi], ac_all[lo:hi], fridge_all[lo:hi] = p, ac, fridge
    return total, ac_all, fridge_all


def inject_faults(total, ac, fridge, first_day, last_day, per_type, rng):
    """Inject labelled faults between first_day and last_day. Returns (power, events)."""
    power = total.copy()
    taken, events = [], []

    def free(a, b):
        return all(b + 60 < s or a > e + 60 for s, e in taken)

    for kind in FAULT_TYPES:
        placed, tries = 0, 0
        while placed < per_type and tries < 500:
            tries += 1
            day = int(rng.integers(first_day, last_day))
            base = day * MIN_PER_DAY
            if kind == "left_on":
                start, dur = base + int(rng.integers(0, MIN_PER_DAY - 250)), int(rng.integers(90, 241))
            elif kind == "night_surge":
                start, dur = base + int(rng.integers(60, 270)), int(rng.integers(10, 31))
            else:  # fridge_fault
                start, dur = base + int(rng.integers(0, MIN_PER_DAY - 400)), int(rng.integers(180, 361))
            end = start + dur
            if end >= len(power) or not free(start, end):
                continue
            sl = slice(start, end)
            if kind == "left_on":
                power[sl] += rng.uniform(600, 1500)
            elif kind == "night_surge":
                power[sl] += rng.uniform(1000, 2000)
            else:
                power[sl] += 150.0 - fridge[sl]            # compressor never switches off
            taken.append((start, end))
            events.append({"type": kind, "start_min": start, "end_min": end})
            placed += 1
    return power, pd.DataFrame(events).sort_values("start_min").reset_index(drop=True)


def add_sensor_noise(power, rng):
    noisy = power * (1 + rng.normal(0, 0.03, len(power))) + rng.normal(0, 2.0, len(power))
    return np.clip(noisy, 0, None)


def to_windows(power):
    """Aggregate 1-minute data into 15-minute windows with causal (past-only) features."""
    n_win = len(power) // WIN
    x = power[: n_win * WIN].reshape(n_win, WIN)
    w = pd.DataFrame({
        "mean": x.mean(axis=1), "max": x.max(axis=1), "min": x.min(axis=1), "std": x.std(axis=1),
    })
    idx = np.arange(n_win)
    w["tod"] = idx % WIN_PER_DAY                                  # window of the day, 0..95
    w["weekend"] = (((idx // WIN_PER_DAY) % 7) >= 5).astype(int)
    w["roll1h"] = w["mean"].rolling(4, min_periods=1).mean()      # past only: no look-ahead
    w["roll3h"] = w["mean"].rolling(12, min_periods=1).mean()
    return w
