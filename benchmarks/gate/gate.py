"""Compares two builds of build.sh. See README.md.

  gate.py scale|perf|ios control <base-out> <base-out> <results-dir> <pairs>
  gate.py scale|perf|ios compare <base-out> <head-out> <results-dir> <pairs>

The control runs first: base against itself. compare needs its result and the same number of pairs.
iOS needs SIM, the simulator's id.
"""
import glob, json, os, random, re, statistics as st, subprocess, sys

LIMIT = 3  # %, for the median change of a row, and points, for the width of its control
UNIT = {"ns": 1, "µs": 1e3, "ms": 1e6}


def parse(kind, text):
    """{row: ns}"""
    if kind == "scale":
        return {m[1]: float(m[2]) for m in re.finditer(r"(\S+x \w+) ns/commit p50=(\d+)", text)}
    if kind == "perf":
        found = re.finditer(r"(?m)^(.*?): median ([\d.]+)(ns|µs|ms)/op", text)
        return {re.sub(r"^test \S+ \.\.\. ", "", m[1]): float(m[2]) * UNIT[m[3]] for m in found}
    line = re.search(r"BENCH (.*)", text)
    return {k: float(v) for k, v in re.findall(r"(\w+)=(\d+) ?\[", line[1])} if line else {}


def command(kind, out):
    if kind == "scale":
        return [f"{out}/scale", "commit_scenes", "--ignored", "--nocapture", "--test-threads=1"]
    if kind == "perf":
        return [f"{out}/perf", "doc::perf", "--nocapture", "--test-threads=1"]
    run = glob.glob(f"{out}/ios/Build/Products/*.xctestrun")
    return ["xcodebuild", "test-without-building", "-xctestrun", run[0], "-destination", f"platform=iOS Simulator,id={os.environ['SIM']}",
            "-only-testing:BakeNativeKitTests/FullCommitBench"]


def rows_of(pairs):
    """{row: numbers} for the pairs [(base rows, other rows)]. The interval is a bootstrap over the pairs with a fixed seed."""
    rnd, found = random.Random(1), {}
    for row in pairs[0][0]:
        a, b = [p[0][row] for p in pairs], [p[1][row] for p in pairs]
        found[row] = {"base": st.median(a), "other": st.median(b)}
        if min(a + b) == 0 or st.median(a) < 100:
            continue  # a few steps of the clock: no percentage
        d = [(y / x - 1) * 100 for x, y in zip(a, b)]
        boot = sorted(st.median(rnd.choices(d, k=len(d))) for _ in range(10000))
        found[row] |= {"change": st.median(d), "low": boot[250], "high": boot[9749]}
    return found


def line(row, n, control=None):
    text = f"{row}: {n['base']:.0f} -> {n['other']:.0f} ns"
    if "change" not in n:
        return f"{text}, too short for the clock: cannot answer"
    width = n["high"] - n["low"]
    text += f", {n['change']:+.2f} % [{n['low']:+.2f}, {n['high']:+.2f}], width {width:.2f}"
    if control is None:
        return text + (": too wide" if width > LIMIT else "")
    if "change" not in control or control["high"] - control["low"] > LIMIT:
        return f"{text}: cannot answer (control)"
    return text + (": above the limit" if n["change"] > LIMIT else ": pass")


def main(kind, mode, base, other, results, pairs):
    pairs = int(pairs)
    os.makedirs(results, exist_ok=True)
    name = f"{results}/{kind}-{{}}"
    control = {}
    if mode == "control" and os.path.realpath(base) != os.path.realpath(other):
        sys.exit("a control compares one build with itself")
    if mode == "compare":
        with open(name.format("control.json")) as f:
            before = json.load(f)
        if before["pairs"] != pairs:
            sys.exit(f"the control had {before['pairs']} pairs")
        control = before["rows"]
    raw = open(name.format(f"{mode}.jsonl"), "x")  # never writes over an earlier run
    good, dropped, rows = [], [], set(control) or None
    for i in range(pairs):
        got = {}
        for side, out in (("base", base), ("other", other))[:: 1 if i % 2 == 0 else -1]:
            r = subprocess.run(command(kind, out), capture_output=True, text=True)
            values = parse(kind, r.stdout + r.stderr) if r.returncode == 0 else {}
            raw.write(json.dumps({"pair": i, "side": side, "exit": r.returncode, "load": os.getloadavg()[0], "rows": values, "output": (r.stdout + r.stderr)[-4000:]}) + "\n")
            raw.flush()
            rows = rows or set(values) or None
            got[side] = values if values and set(values) == rows else None
        bad = [s for s, v in got.items() if v is None]
        if bad:
            dropped.append((i, bad))
        else:
            good.append((got["base"], got["other"]))
    found = rows_of(good) if good else {}
    with open(name.format(f"{mode}.json"), "x") as f:
        json.dump({"pairs": pairs, "dropped": dropped, "rows": found}, f, indent=1)
    lines = [f"== {kind} {mode}: {len(good)} of {pairs} pairs, dropped {dropped or 'none'}"]
    lines += [line(r, n, control[r] if mode == "compare" else None) for r, n in found.items()]
    with open(name.format(f"{mode}.txt"), "x") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    return 1 if dropped else 0


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) != 6 or a[0] not in ("scale", "perf", "ios") or a[1] not in ("control", "compare"):
        sys.exit(__doc__)
    sys.exit(main(*a))
