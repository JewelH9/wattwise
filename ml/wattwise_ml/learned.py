import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, IsolationForest

from .features import BASE, KEY, window_features
from .simulate import MIN_PER_DAY, WIN, WIN_PER_DAY

NOT_MONOTONE = {"std15", "mean720", "tod_sin", "tod_cos", "weekend"}


FAULT_SPECS = [
    (600, 2500, 5, 40),      # surge: a big load for a short time
    (300, 2000, 60, 300),    # sustained: an appliance left on
    (80, 400, 120, 480),     # stuck-on base load: something that never switches off
]


class SlotProfile:
    """Median and 95th percentile of each key feature for every (weekday|weekend, quarter-hour) slot,
    pooled with the neighbouring slots. Learned from normal history only."""

    def __init__(self, cols=KEY, pool=1):
        self.cols, self.pool = list(cols), pool

    def fit(self, f):
        self.q50, self.q95 = {}, {}
        for c in self.cols:
            lo, hi = np.zeros((2, WIN_PER_DAY)), np.zeros((2, WIN_PER_DAY))
            groups = {(int(we), int(t)): g.to_numpy() for (we, t), g in f.groupby(["weekend", "tod"])[c]}
            everything = f[c].to_numpy()
            for we in (0, 1):
                for t in range(WIN_PER_DAY):
                    v = np.concatenate([groups.get((we, (t + k) % WIN_PER_DAY), np.empty(0))
                                        for k in range(-self.pool, self.pool + 1)])
                    if len(v) < 5:                     
                        v = everything
                    lo[we, t], hi[we, t] = np.percentile(v, [50, 95])
            self.q50[c], self.q95[c] = lo, hi
        return self

    def excess(self, f):
        """Watts above the slot's normal: the natural unit, because faults ADD watts."""
        we, t = f["weekend"].to_numpy(), f["tod"].to_numpy()
        out = {}
        for c in self.cols:
            out[f"{c}_over95"] = f[c].to_numpy() - self.q95[c][we, t]
            out[f"{c}_over50"] = f[c].to_numpy() - self.q50[c][we, t]
        return pd.DataFrame(out, index=f.index)


def feature_matrix(f, profile):
    X = f[BASE].copy()
    X["tod_sin"] = np.sin(2 * np.pi * f["tod"] / WIN_PER_DAY)
    X["tod_cos"] = np.cos(2 * np.pi * f["tod"] / WIN_PER_DAY)
    X["weekend"] = f["weekend"]
    return pd.concat([X, profile.excess(f)], axis=1)


def inject_training_faults(power, rng, n_faults):
    """Add random synthetic faults on top of (real) normal power. Returns (faulty power, per-minute fault flag)."""
    p = power.copy()
    active = np.zeros(len(p))
    for _ in range(n_faults):
        lo_w, hi_w, lo_d, hi_d = FAULT_SPECS[int(rng.integers(len(FAULT_SPECS)))]
        dur = int(rng.integers(lo_d, hi_d + 1))
        start = int(rng.integers(0, len(p) - dur))
        p[start:start + dur] += rng.uniform(lo_w, hi_w)
        active[start:start + dur] = 1.0
    return p, active


class BaseLoadForest:
    name = "Isolation Forest + base-load features"

    def __init__(self, seed=0):
        self.seed = seed

    def fit(self, power_fit):
        f = window_features(power_fit)
        self.profile = SlotProfile().fit(f)
        self.model = IsolationForest(n_estimators=300, random_state=self.seed, n_jobs=-1)
        self.model.fit(feature_matrix(f, self.profile).to_numpy())
        return self

    def score(self, f):
        return -self.model.score_samples(feature_matrix(f, self.profile).to_numpy())


class FaultInjectionGBM:
    name = "Learned (fault-injection GBM)"

    def __init__(self, seed=0, copies=6):
        self.seed, self.copies = seed, copies

    def fit(self, power_fit):
        rng = np.random.default_rng(self.seed + 1000)
        clean = window_features(power_fit)
        self.profile = SlotProfile().fit(clean)         # "normal" comes from clean history only

        X = [feature_matrix(clean, self.profile)]
        y = [np.zeros(len(clean), dtype=bool)]
        n_faults = max(10, len(power_fit) // MIN_PER_DAY)    # about one fault per day of history
        for _ in range(self.copies):
            faulty, active = inject_training_faults(power_fit, rng, n_faults)
            f = window_features(faulty)
            # Positive once the fault has been present for 15+ of the last 60 minutes. That includes the
            # hour after it ends, when the trailing features are still elevated.
            recent = pd.Series(active).rolling(60, min_periods=1).sum().to_numpy()
            end = (np.arange(len(f)) + 1) * WIN - 1
            X.append(feature_matrix(f, self.profile))
            y.append(recent[end] >= 15)

        X = pd.concat(X, ignore_index=True)
        y = np.concatenate(y)
        mono = [0 if c in NOT_MONOTONE else 1 for c in X.columns]
        self.model = HistGradientBoostingClassifier(
            max_iter=200, learning_rate=0.06, max_depth=4, min_samples_leaf=30,
            l2_regularization=1.0, monotonic_cst=mono, early_stopping=False,
            random_state=self.seed,
        )
        self.model.fit(X, y)
        return self

    def score(self, f):
        return self.model.decision_function(feature_matrix(f, self.profile))