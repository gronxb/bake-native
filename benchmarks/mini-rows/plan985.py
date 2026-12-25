"""plan985.py <raw file of scrolldiag985.py> <rounds> : was the instrument good, and how many pairs does the control need?
Good: in each page and run 480 steps and the planted time (at most 10 % more), and the plant is seen within 10 % in instructions.
Pairs: from the runs without a plant (rounds x 1 per page) all differences between two runs; n differences are drawn 1000 times and the control's own rule is asked
(half range at most 1.5 points, whole range within -3..+3 %). The smallest n of 12..24 where BOTH pages pass together in 90 % or more. Exit 0 and `PAIRS n`, 3 when more than 24 are needed, 1 when the instrument is not proven."""
import json, statistics as st, sys
import numpy as np
from scrolldiag985 import PAGES


def proof(raw, rounds):
    bad, seen = [], []
    for p in PAGES:
        got = {ms: [r["pages"][p] for r in raw if r["ms"] == ms and p in r["pages"] and not r["exit"]] for ms in (0, 1, 2)}
        if [len(got[ms]) for ms in got] != [rounds] * 3: bad.append(f"{p}: {[len(v) for v in got.values()]} runs, not {rounds} each"); continue
        for ms, v in got.items():
            bad += [f"{p}, {ms} ms: steps {x['steps']:.0f}, plantMs {x['plantMs']}" for x in v if x["steps"] != 480 or not 480 * ms <= x["plantMs"] <= 480 * ms * 1.1]
        for ms in (1, 2):
            med = lambda m, k: st.median(x[k] for x in got[m]); share = 100 * (med(ms, "instr") - med(0, "instr")) / med(ms, "plantInstr"); seen.append(f"{p} {ms} ms {share:.1f} %")
            if not 90 <= share <= 110: bad.append(f"{p}: {ms} ms seen as {share:.1f} %")
    return bad, seen


def chance(values, n, sims=1000, boots=300, seed=1):
    """For each page's runs without a plant: a row of sims, good or not."""
    rng = np.random.default_rng(seed); ok = np.ones(sims, bool); halves = []
    for v in values:
        d = np.array([(b / a - 1) * 100 for i, a in enumerate(v) for j, b in enumerate(v) if i != j]); d = d - np.median(d)
        draws = rng.choice(d, (sims, n)); m = np.sort(np.median(draws[np.arange(sims)[:, None, None], rng.integers(0, n, (sims, boots, n))], axis=2), axis=1)
        lo, hi = m[:, int(boots * .025)], m[:, int(boots * .975) - 1]; ok &= (hi - lo <= 3) & (lo >= -3) & (hi <= 3); halves.append(float(np.median(hi - lo) / 2))
    return 100 * ok.mean(), halves


if __name__ == "__main__":
    raw = [json.loads(l) for l in open(sys.argv[1])]; bad, seen = proof(raw, int(sys.argv[2]))
    print("plant seen in instructions:", ", ".join(seen) or "nothing", "|", "ok" if not bad else "FAILED")
    if bad: print("\n".join(bad[:12])); sys.exit(1)
    values = [[r["pages"][p]["instr"] for r in raw if r["ms"] == 0] for p in PAGES]
    for n in range(12, 25, 2):
        c, h = chance(values, n); print(f"{n} pairs: expected half range {h[0]:.2f} and {h[1]:.2f} points, both controls pass in {c:.0f} %")
        if c >= 90: print(f"PAIRS {n}"); sys.exit(0)
    print("the control needs more than 24 pairs: no row starts"); sys.exit(3)
