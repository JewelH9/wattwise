import numpy as np
import pandas as pd

from .simulate import WIN, WIN_PER_DAY

BASE = ["mean15", "peak15", "std15", "base30", "base60", "mean60", "mean180", "mean720"]
KEY = ["peak15", "base30", "base60", "mean60", "mean180"]   # also compared with the slot's normal


def window_features(power, tod=None, weekend=None):
    """power: 1-minute watts. tod / weekend: optional per-window labels
    (derived from a Monday 00:00 start if omitted, which is how the synthetic data is built)."""
    s = pd.Series(np.asarray(power, dtype=float))
    n_win = len(s) // WIN
    end = (np.arange(n_win) + 1) * WIN - 1            # last minute of each window

    def roll(size, how):
        return getattr(s.rolling(size, min_periods=1), how)().to_numpy()[end]

    f = pd.DataFrame({
        "mean15": roll(15, "mean"),
        "peak15": roll(15, "max"),                    # highest power in the window
        "std15": roll(15, "std"),
        "base30": roll(30, "min"),                    # base load: the LOWEST power seen lately.
        "base60": roll(60, "min"),                    # Stuck-on loads can't hide from these.
        "mean60": roll(60, "mean"),
        "mean180": roll(180, "mean"),
        "mean720": roll(720, "mean"),                 # how heavy the day has been (hot day etc.)
    })
    f["std15"] = f["std15"].fillna(0.0)

    idx = np.arange(n_win)
    f["tod"] = (idx % WIN_PER_DAY) if tod is None else np.asarray(tod)
    f["weekend"] = ((((idx // WIN_PER_DAY) % 7) >= 5).astype(int)
                    if weekend is None else np.asarray(weekend).astype(int))
    return f