import sys
from pathlib import Path

import numpy as np
import pandas as pd

from run_experiment import (CAL_DAYS, FAULTS_PER_TYPE, FIT_DAYS, OPERATING_Q, QUANTILES, TEST_DAYS, evaluate)
from wattwise_ml.detectors import HybridDetector, StaticThreshold
from wattwise_ml.features import window_features
from wattwise_ml.learned import BaseLoadForest, FaultInjectionGBM
from wattwise_ml.simulate import (
    FAULT_TYPES, MIN_PER_DAY, WIN_PER_DAY, add_sensor_noise, inject_faults, make_normal, to_windows,
)

SEEDS = list(range(8))
OUT = Path("results")


def one_run(seed):
    rng = np.random.default_rng(seed)               # same data as v1 for the same seed
    n_days = FIT_DAYS + CAL_DAYS + TEST_DAYS
    total, ac, fridge = make_normal(n_days, rng)
    test_first = FIT_DAYS + CAL_DAYS
    power, events = inject_faults(total, ac, fridge, test_first, n_days - 1, FAULTS_PER_TYPE, rng)
    power = add_sensor_noise(power, rng)

    W = to_windows(power)                           # 15-minute averages, used by the v1 detectors
    F = window_features(power)                      # base-load features, used by the v2 detectors
    n_fit, n_cal = FIT_DAYS * WIN_PER_DAY, (FIT_DAYS + CAL_DAYS) * WIN_PER_DAY
    fit_power = power[: FIT_DAYS * MIN_PER_DAY]

    rows = []

    def record(name, cal_scores, test_scores):
        for q in QUANTILES:
            flags = test_scores > np.quantile(cal_scores, q)   # threshold set on normal calibration data
            rows.append({"seed": seed, "detector": name, "q": q, **evaluate(flags, events, n_cal)})

    for det in (StaticThreshold(), HybridDetector(seed)):
        det.fit(W.iloc[:n_fit])
        record(det.name, det.score(W.iloc[n_fit:n_cal]), det.score(W.iloc[n_cal:]))
    for det in (BaseLoadForest(seed), FaultInjectionGBM(seed)):
        det.fit(fit_power)
        record(det.name, det.score(F.iloc[n_fit:n_cal]), det.score(F.iloc[n_cal:]))
    return rows


def make_plot(flat):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    colors = {"Static threshold": "#8A97A0",
              "Hybrid (Isolation Forest + slot tail)": "#E09A8F",
              "Isolation Forest + base-load features": "#0A6FA8",
              "Learned (fault-injection GBM)": "#C62F1F"}
    fig, ax = plt.subplots(figsize=(7.5, 4.6))
    for det, g in flat.groupby("detector", sort=False):
        c = g.groupby("q")[["false_per_week", "recall"]].mean().sort_values("false_per_week")
        ax.plot(c.false_per_week, c.recall, marker="o", ms=4, label=det, color=colors.get(det))
    ax.set_xlabel("False alerts per week (lower is better)")
    ax.set_ylabel("Faults detected (recall)")
    ax.set_ylim(0, 1.03)
    ax.grid(alpha=0.3)
    ax.legend(loc="lower right", fontsize=8)
    ax.set_title(f"v2: detection vs false-alarm trade-off (mean of {len(SEEDS)} runs)")
    fig.tight_layout()
    fig.savefig(OUT / "tradeoff_v2.png", dpi=160)


def main():
    OUT.mkdir(exist_ok=True)
    rows = []
    for seed in SEEDS:
        rows += one_run(seed)
        print(f"seed {seed} done", file=sys.stderr)

    df = pd.DataFrame(rows)
    flat = pd.concat([df.drop(columns="by_type"), pd.DataFrame(list(df["by_type"]))], axis=1)
    flat.to_csv(OUT / "v2_all_runs.csv", index=False)

    op = flat[flat.q == OPERATING_Q]
    print(f"\nOperating point: alert threshold = {OPERATING_Q:.1%} quantile of normal calibration data")
    print(f"Mean over {len(SEEDS)} seeds, {TEST_DAYS} test days each, {FAULTS_PER_TYPE * len(FAULT_TYPES)} faults per seed\n")
    for det, g in op.groupby("detector", sort=False):
        print(det)
        print(f"  event recall      {g.recall.mean():.2f} +- {g.recall.std():.2f}")
        print(f"  alert precision   {g.precision.mean():.2f} +- {g.precision.std():.2f}")
        print(f"  false alerts/week {g.false_per_week.mean():.2f} +- {g.false_per_week.std():.2f}")
        print(f"  median delay      {g.delay_min.mean():.0f} min")
        print("  recall by fault   " + "  ".join(f"{t} {g[t].mean():.2f}" for t in FAULT_TYPES))
    make_plot(flat)


if __name__ == "__main__":
    main()