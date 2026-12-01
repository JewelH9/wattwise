import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

from wattwise_ml.simulate import (
    FAULT_TYPES, MIN_PER_DAY, WIN, WIN_PER_DAY,
    add_sensor_noise, inject_faults, make_normal, to_windows,
)
from wattwise_ml.detectors import (
    HybridDetector, IsolationForestDetector, SlotBaseline, SlotTail, StaticThreshold,
)

FIT_DAYS, CAL_DAYS, TEST_DAYS = 42, 28, 21
FAULTS_PER_TYPE = 8
SEEDS = [0, 1, 2, 3, 4, 5, 6, 7]     # development used seeds 100-102; these are held out
OPERATING_Q = 0.997                  # flag the top 0.3% of normal calibration windows
QUANTILES = [0.95, 0.97, 0.98, 0.99, 0.995, 0.997, 0.998, 0.999, 0.9995]
MERGE_GAP = 2                        # flagged windows this close belong to one alert
SLACK_BEFORE, SLACK_AFTER = 1, 4     # an alert within these windows of a fault counts as that fault
OUT = Path("results")


def make_alerts(flags):
    idx = np.flatnonzero(flags)
    alerts = []
    for i in idx:
        if alerts and i - alerts[-1][1] <= MERGE_GAP:
            alerts[-1][1] = i
        else:
            alerts.append([i, i])
    return alerts


def evaluate(flags, events, test_offset_win):
    alerts = make_alerts(flags)
    spans = [(int(e.start_min // WIN) - test_offset_win,
              int((e.end_min - 1) // WIN) - test_offset_win) for e in events.itertuples()]
    hit, delays = [False] * len(spans), []
    true_alerts = 0
    for a0, a1 in alerts:
        matched = False
        for k, (s0, s1) in enumerate(spans):
            if a0 <= s1 + SLACK_AFTER and a1 >= s0 - SLACK_BEFORE:
                matched, hit[k] = True, True
        true_alerts += matched
    for k, (s0, s1) in enumerate(spans):
        if hit[k]:
            first = np.flatnonzero(flags[max(0, s0 - SLACK_BEFORE): s1 + SLACK_AFTER + 1])
            if len(first):
                w_end = (max(0, s0 - SLACK_BEFORE) + first[0] + 1) * WIN
                delays.append(max(0, w_end - (events.iloc[k].start_min - test_offset_win * WIN)))
    n_alerts = len(alerts)
    return {
        "recall": float(np.mean(hit)),
        "precision": true_alerts / n_alerts if n_alerts else np.nan,
        "false_per_week": (n_alerts - true_alerts) / (TEST_DAYS / 7),
        "delay_min": float(np.median(delays)) if delays else np.nan,
        "by_type": {t: float(np.mean([h for h, e in zip(hit, events.itertuples()) if e.type == t]))
                    for t in FAULT_TYPES},
    }


def one_run(seed):
    rng = np.random.default_rng(seed)
    n_days = FIT_DAYS + CAL_DAYS + TEST_DAYS
    total, ac, fridge = make_normal(n_days, rng)
    test_first = FIT_DAYS + CAL_DAYS
    power, events = inject_faults(total, ac, fridge, test_first, n_days - 1, FAULTS_PER_TYPE, rng)
    power = add_sensor_noise(power, rng)

    w = to_windows(power)
    fit_w = w.iloc[: FIT_DAYS * WIN_PER_DAY]
    cal_w = w.iloc[FIT_DAYS * WIN_PER_DAY: test_first * WIN_PER_DAY]
    test_off = test_first * WIN_PER_DAY
    test_w = w.iloc[test_off:]

    rows = []
    for det in (StaticThreshold(), SlotBaseline(), SlotTail(), IsolationForestDetector(seed), HybridDetector(seed)):
        det.fit(fit_w)
        cal_scores, test_scores = det.score(cal_w), det.score(test_w)
        for q in QUANTILES:
            res = evaluate(test_scores > np.quantile(cal_scores, q), events, test_off)
            rows.append({"seed": seed, "detector": det.name, "q": q, **res})
    return rows, (power, events)


def main():
    OUT.mkdir(exist_ok=True)
    rows, sample = [], None
    for seed in SEEDS:
        r, s = one_run(seed)
        rows += r
        sample = sample or s
        print(f"seed {seed} done", file=sys.stderr)

    df = pd.DataFrame(rows)
    flat = pd.concat([df.drop(columns="by_type"), pd.DataFrame(list(df["by_type"]))], axis=1)
    flat.to_csv(OUT / "all_runs.csv", index=False)

    op = flat[flat.q == OPERATING_Q]
    cols = ["recall", "precision", "false_per_week", "delay_min"] + FAULT_TYPES
    summary = op.groupby("detector")[cols].agg(["mean", "std"]).round(2)
    summary.to_csv(OUT / "summary.csv")

    print(f"\nOperating point: alert threshold = {OPERATING_Q:.1%} quantile of normal calibration data")
    print(f"Mean over {len(SEEDS)} seeds, {TEST_DAYS} test days each, {FAULTS_PER_TYPE * len(FAULT_TYPES)} faults per seed\n")
    for det, g in op.groupby("detector", sort=False):
        print(f"{det}")
        print(f"  event recall      {g.recall.mean():.2f} +- {g.recall.std():.2f}")
        print(f"  alert precision   {g.precision.mean():.2f} +- {g.precision.std():.2f}")
        print(f"  false alerts/week {g.false_per_week.mean():.2f} +- {g.false_per_week.std():.2f}")
        print(f"  median delay      {g.delay_min.mean():.0f} min")
        print("  recall by fault   " + "  ".join(f"{t} {g[t].mean():.2f}" for t in FAULT_TYPES))
    make_plots(flat, sample)
    json.dump({"operating_q": OPERATING_Q, "seeds": SEEDS}, open(OUT / "config.json", "w"))


def make_plots(flat, sample):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    colors = {"Static threshold": "#8A97A0",
              "Time-of-day baseline v1 (median/MAD)": "#9DB8C9",
              "Time-of-day baseline v2 (per-slot tail)": "#0A6FA8",
              "Isolation Forest": "#E09A8F",
              "Hybrid (Isolation Forest + slot tail)": "#C62F1F"}

    fig, ax = plt.subplots(figsize=(7.5, 4.6))
    for det, g in flat.groupby("detector", sort=False):
        c = g.groupby("q")[["false_per_week", "recall"]].mean().sort_values("false_per_week")
        ax.plot(c.false_per_week, c.recall, marker="o", ms=4, label=det, color=colors[det])
    ax.set_xlabel("False alerts per week (lower is better)")
    ax.set_ylabel("Faults detected (recall)")
    ax.set_ylim(0, 1.03)
    ax.grid(alpha=0.3)
    ax.legend(loc="lower right", fontsize=8)
    ax.set_title(f"Detection vs false-alarm trade-off (mean of {len(SEEDS)} runs)")
    fig.tight_layout()
    fig.savefig(OUT / "tradeoff.png", dpi=160)

    power, events = sample
    start_day = FIT_DAYS + CAL_DAYS
    day0 = None
    for e in events.itertuples():                 # show the first week containing a fault
        day0 = int(e.start_min // MIN_PER_DAY)
        break
    lo = day0 * MIN_PER_DAY
    hi = lo + 4 * MIN_PER_DAY
    t = np.arange(lo, hi) / 60.0 / 24.0
    fig, ax = plt.subplots(figsize=(9, 3.4))
    ax.plot(t, power[lo:hi], lw=0.6, color="#15202B")
    for e in events.itertuples():
        if lo <= e.start_min < hi:
            ax.axvspan(e.start_min / 1440, e.end_min / 1440, color="#C62F1F", alpha=0.25)
            ax.text(e.start_min / 1440 + 0.005, ax.get_ylim()[1] * 0.97, e.type, fontsize=7,
                    color="#C62F1F", rotation=90, va="top")
    ax.set_xlabel("Day")
    ax.set_ylabel("Power (W)")
    ax.set_title("Synthetic data with injected faults (shaded)")
    fig.tight_layout()
    fig.savefig(OUT / "sample_data.png", dpi=160)


if __name__ == "__main__":
    main()
