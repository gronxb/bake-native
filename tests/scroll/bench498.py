"""#498 only. One exclusive arm64 Simlock session, two release APKs already installed."""
import json
import math
import os
from pathlib import Path
import re
from statistics import median
import subprocess
import sys
import time
import uuid

PAIRS = 40
LIMIT = 3.0
ROWS = {1: "frame", 2: "fixed", 3: "intrinsic", 4: "mount"}
LABELS = ["commit", "commit+layout"]
SESSION = os.environ["S"]
OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=False)


def device(*args):
    exe = "agent-device.cmd" if os.name == "nt" else "agent-device"
    return subprocess.check_output(
        [exe, *args, "--session", SESSION], text=True, timeout=90
    )


def sample(side, rows):
    run = uuid.uuid4().hex
    mask = sum(1 << (r - 1) for r in rows)
    app = "com.bakenative.demo." + side
    args = ["--es", "rows", str(mask), "--es", "run", run]
    device("open", app, "--activity", app + "/com.bakenative.Commit498Activity",
           *["--launch-args=" + arg for arg in args], "--relaunch", "--no-snapshot")
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        time.sleep(3)
        snapshot = " ".join(device("snapshot").split())
        if "FAILED498" in snapshot:
            raise RuntimeError(snapshot)
        found = re.search(r"BENCH498 " + run + r" (.*?)sum=\d+ END", snapshot)
        if not found:
            continue
        data = {int(r): (int(c), int(l)) for r, c, l in re.findall(r"(\d+)=(\d+)/(\d+)", found[1])}
        if set(data) != set(rows) or any(not 0 < c <= l for c, l in data.values()):
            raise RuntimeError(snapshot)
        return data
    raise TimeoutError(run)


def interval(values):
    # Invert a two-sided sign test. For 40 pairs the central 95% interval
    # conservatively uses order statistics 14 and 27 (96.15% coverage).
    assert len(values) == PAIRS
    xs = sorted(values)
    tail = 0
    for i in range(PAIRS):
        tail += math.comb(PAIRS, i)
        if 2 * tail / 2**PAIRS > .05:
            return median(xs), xs[i], xs[-i - 1]


def series(name, rows, second):
    diffs = {(r, t): [] for r in rows for t in range(2)}
    with (OUT / (name + ".jsonl")).open("x") as stream:
        for i in range(PAIRS):
            order = [0, 1] if i % 2 == 0 else [1, 0]
            pair = [None, None]
            for lane in order:
                pair[lane] = sample(["base", second][lane], rows)
            stream.write(json.dumps(dict(pair=i, order=order, values=pair)) + "\n")
            stream.flush()
            print(name, i + 1, pair, flush=True)
            for r, t in diffs:
                diffs[r, t].append(100 * (pair[1][r][t] / pair[0][r][t] - 1))
    return {key: interval(vals) for key, vals in diffs.items()}


def report(name, results):
    lines = []
    for (r, t), (estimate, lo, hi) in results.items():
        if name == "calibration":
            verdict = "cannot answer" if hi - lo > LIMIT else "eligible"
        else:
            verdict = "pass" if estimate <= LIMIT else "fail"
        lines.append(f"{ROWS[r]} {LABELS[t]} {estimate:+.3f}% [{lo:+.3f}, {hi:+.3f}] {verdict}")
    print(*lines, sep="\n", flush=True)
    (OUT / (name + ".txt")).write_text("\n".join(lines) + "\n")


cal = series("calibration", list(ROWS), "base")
report("calibration", cal)
eligible = [r for r in ROWS if all(cal[r, t][2] - cal[r, t][1] <= LIMIT for t in range(2))]
if eligible:
    report("comparison", series("comparison", eligible, "head"))
