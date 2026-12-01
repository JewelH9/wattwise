"""Anomaly detectors with one interface: fit(windows) then score(windows).
A higher score means more unusual."""
import numpy as np
from sklearn.ensemble import IsolationForest

from .simulate import WIN_PER_DAY

IF_COLUMNS = ["mean", "max", "min", "std", "roll1h", "roll3h", "weekend"]


def _time_features(w):
    return (np.sin(2 * np.pi * w["tod"] / WIN_PER_DAY), np.cos(2 * np.pi * w["tod"] / WIN_PER_DAY))


class StaticThreshold:
    """What most hobby projects do: alert when power is above a fixed number."""
    name = "Static threshold"

    def fit(self, w):
        return self

    def score(self, w):
        return w["mean"].to_numpy()


def _pooled_slots(w, col, pool):
    """Samples per (weekday|weekend, quarter-hour) slot, pooled with +-pool neighbouring slots."""
    groups = {(int(we), int(t)): g.to_numpy() for (we, t), g in w.groupby(["weekend", "tod"])[col]}
    for we in (0, 1):
        for t in range(WIN_PER_DAY):
            yield we, t, np.concatenate(
                [groups.get((we, (t + k) % WIN_PER_DAY), np.empty(0)) for k in range(-pool, pool + 1)])


class SlotBaseline:
    """v1: 'normal for this time of day' as median and MAD; score = |x - median| / spread."""
    name = "Time-of-day baseline v1 (median/MAD)"

    def __init__(self, pool=1, floor_w=40.0):
        self.pool, self.floor_w = pool, floor_w

    def fit(self, w):
        self.med = np.zeros((2, WIN_PER_DAY))
        self.scale = np.zeros((2, WIN_PER_DAY))
        for we, t, vals in _pooled_slots(w, "mean", self.pool):
            med = np.median(vals)
            self.med[we, t] = med
            self.scale[we, t] = max(1.4826 * np.median(np.abs(vals - med)), self.floor_w)
        return self

    def score(self, w):
        we, t = w["weekend"].to_numpy(), w["tod"].to_numpy()
        return np.abs(w["mean"].to_numpy() - self.med[we, t]) / self.scale[we, t]


class SlotTail:
    """v2: normalise by each slot's own upper tail, so one threshold suits quiet and bursty slots alike.
    score = (x - median) / (average excess above the median), taking the worst of the window mean
    and the 1-hour and 3-hour rolling means (the rolling ones catch appliances left on)."""
    name = "Time-of-day baseline v2 (per-slot tail)"

    def __init__(self, cols=("mean", "roll1h", "roll3h"), pool=1, floor_w=30.0):
        self.cols, self.pool, self.floor_w = cols, pool, floor_w

    def fit(self, w):
        self.med, self.lam = {}, {}
        for c in self.cols:
            med, lam = np.zeros((2, WIN_PER_DAY)), np.zeros((2, WIN_PER_DAY))
            for we, t, vals in _pooled_slots(w, c, self.pool):
                m = np.median(vals)
                excess = vals[vals > m] - m
                med[we, t] = m
                lam[we, t] = max(excess.mean() if len(excess) else 0.0, self.floor_w)
            self.med[c], self.lam[c] = med, lam
        return self

    def normalised(self, w):
        we, t = w["weekend"].to_numpy(), w["tod"].to_numpy()
        return np.column_stack([(w[c].to_numpy() - self.med[c][we, t]) / self.lam[c][we, t] for c in self.cols])

    def score(self, w):
        return self.normalised(w).max(axis=1)


class IsolationForestDetector:
    """Learns what normal windows look like in a multi-feature space; no hand-made baseline."""
    name = "Isolation Forest"

    def __init__(self, seed=0):
        self.model = IsolationForest(n_estimators=200, random_state=seed, n_jobs=-1)

    def _x(self, w):
        s, c = _time_features(w)
        return np.column_stack([w[IF_COLUMNS].to_numpy(), s, c])

    def fit(self, w):
        self.model.fit(self._x(w))
        return self

    def score(self, w):
        return -self.model.score_samples(self._x(w))


class HybridDetector(IsolationForestDetector):
    """Isolation Forest that also sees how far each window is from its slot's normal."""
    name = "Hybrid (Isolation Forest + slot tail)"

    def __init__(self, seed=0):
        super().__init__(seed)
        self.tail = SlotTail()

    def _x(self, w):
        return np.hstack([super()._x(w), self.tail.normalised(w)])

    def fit(self, w):
        self.tail.fit(w)
        return super().fit(w)
