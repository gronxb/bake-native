"""Compares two builds of build.sh. See README.md.

  gate.py scale|perf|ios|boxes|text|kerning|start|scroll control <base-out> <base-out> <results-dir> <pairs>
  gate.py scroll|text|kerning prove <base-out> <base-out> <results-dir> <pairs>
  gate.py scale|perf|ios|boxes|text|kerning|start|scroll compare <base-out> <head-out> <results-dir> <pairs>

The control runs first: base against itself. compare needs its result and the same number of pairs.
prove is a control whose second side does 1 ms of extra work in each of the 480 steps: the program must see it.
For text and kerning it is 10 % of the time of a sample, and compare starts only after a prove that saw it in each row.
ios, boxes, text, kerning, start and scroll need SIM, the simulator's id.
"""
import filecmp, glob, json, math, os, random, re, statistics as st, subprocess, sys, tempfile, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import settings

LIMIT = 3  # %, for the whole 95 % range of the change, and points, for the width of its control
# Rows with a limit in ns instead: the upper end of the 95 % range of the difference decides (RULES-1017.md). Their control still counts in %.
MOST = {"inline": 1e6}
PLANTED = 10  # %, the extra work of `text prove`


def steady(n):
    """Old against old: the 95 % range is at most 3 points wide, and within 3 % on both sides of 0."""
    return "change" in n and n["high"] - n["low"] <= LIMIT and max(-n["low"], n["high"]) <= LIMIT


def needed(pairs, n):
    """The pairs a control needs for a range of 3 points, half of it 1.5: the width falls with the root of the number. An even number, for the order."""
    return max(pairs, 2 * math.ceil(pairs * ((n["high"] - n["low"]) / LIMIT) ** 2 / 2))


def verdict(n, control):
    """The rule of #738, the same as in style-order/verdict.mjs. The whole range decides, not its middle."""
    if not steady(control):
        return "CANNOT ANSWER (control)"
    if n["high"] <= LIMIT:
        return "ok"
    return "ABOVE 3 %" if n["low"] > LIMIT else "CANNOT ANSWER (range crosses 3 %)"


def verdict_ns(row, n, control):
    """A row of MOST: how much more time one sample takes."""
    if not steady(control):
        return "CANNOT ANSWER (control)"
    return "ok" if n["moreHigh"] <= MOST[row] else f"ABOVE {MOST[row] / 1e6:g} ms: back to the audit"


def seen(n):
    """The planted work of `text prove`: the whole range is as near to it as the limit of a row is to 0."""
    return "change" in n and PLANTED - LIMIT <= n["low"] and n["high"] <= PLANTED + LIMIT


UNIT = {"ns": 1, "µs": 1e3, "ms": 1e6}


def parse(kind, text):
    """{row: ns}"""
    if kind == "scale":
        found = re.finditer(r"(\S+x \w+) ns/(?:commit|update) (?:p50=([\d.]+)|refused)", text)
        return {m[1]: float(m[2]) if m[2] else None for m in found}  # None: a commit or update of the batch did nothing
    if kind == "perf":
        found = re.finditer(r"(?m)^(.*?): median ([\d.]+)(ns|µs|ms)/op", text)
        return {re.sub(r"^test \S+ \.\.\. ", "", m[1]): float(m[2]) * UNIT[m[3]] for m in found}
    if kind == "start":
        found = {}
        for app, text in re.findall(r"(?m)^(\w+)-norrow .*?BAKE_IOS_HYDRATED (.*)$", text):
            fields = dict(f.split("=", 1) for f in text.split() if "=" in f)
            if fields.get("baked") != "true" or fields.get("viewsCreatedOnAdopt") != "0":
                return {}  # the first-screen snapshot was not taken over: another path, not a time
            for metric in ("firstCommitMs", "processHydratedMs"):
                found[f"{app} {metric}"] = float(fields[metric]) * 1e6
        return found
    if kind == "scroll":
        found = {}
        for app, text in re.findall(r"(?m)^(\w+)-coinlist20hz .*?GATE_SCROLL (.*)$", text):
            fields = dict(f.split("=", 1) for f in text.split() if "=" in f)
            if fields["steps"] != "480" or fields["distance"] != "9600" or int(fields["commits"]) == 0:
                return {}  # not the whole scroll, or a list without live prices
            found[f"{app} mainCpuMs"] = float(fields["mainCpuMs"]) * 1e6
            found[f"{app} commits"] = float(fields["commits"])
            found[f"{app} hostCalls"] = float(fields["hostCalls"])
        return found
    line = re.search(r"BENCH (.*)", text)
    return {k: float(v) for k, v in re.findall(r"([\w-]+)=(\d+) ?\[", line[1])} if line else {}


def calls(text):
    """{row: host calls of one commit}. The program has checked that they are the same in each of its samples."""
    return {row: int(n) for row, n in re.findall(r"(?m)^CALLS (\w+)=(\d+)", text)}


def mounted(text):
    """{page: what one start of it mounted}, from the host's own line."""
    return {page: {k: int(v) for k, v in re.findall(r"\b(viewsBeforeHermes|adoptedNodes)=(\d+)", line)}
            for page, line in re.findall(r"(?m)^(\S+) .*?BAKE_IOS_HYDRATED (.*)$", text)}


# The tests of perf.rs at the old commit. A later version has more, and a pair counts only when both sides have the same rows.
PERF = ("following_siblings", "preceding_siblings", "sparse_update", "balanced_heading")


TESTS = {"ios": "FullCommitBench", "boxes": "PlainBoxBench", "text": "TextCommitBench", "kerning": "KerningCommitBench"}
PROVED = ("text", "kerning")  # they prove their planted work before compare, and say their host calls


def command(kind, out):
    if kind == "scale":
        return [f"{out}/scale", "commit_scenes", "--ignored", "--nocapture", "--test-threads=1"]
    if kind == "perf":
        return [f"{out}/perf", "--exact", *(f"doc::perf::{name}" for name in PERF), "--nocapture", "--test-threads=1"]
    if kind in APPS:
        return [sys.executable, os.path.abspath(__file__), "launch", kind, out]
    run = glob.glob(f"{out}/{kind}/Build/Products/*.xctestrun")
    return ["xcodebuild", "test-without-building", "-xctestrun", run[0], "-destination", f"platform=iOS Simulator,id={os.environ['SIM']}",
            "-only-testing:BakeNativeKitTests/" + TESTS[kind]]


def simctl(*args):
    return subprocess.run(["xcrun", "simctl", *args], capture_output=True, text=True, check=True).stdout.strip()


APPS = {  # the app, its pages, the host's mode, the line it prints and the seconds to wait for it
    "start": ("BakeBenchIOS.app", ("react-norrow", "octane-norrow"), "cold-norrow", "BAKE_IOS_HYDRATED ", 15),
    "scroll": ("BakeScrollIOS.app", ("react-coinlist20hz",),  # the Octane list builds on neither side (#562)
               "coinlist", "GATE_SCROLL ", 40),
}


def launch(kind, out):
    """One launch of each page. Prints the host's line for each, with the page's name in front."""
    file, pages, mode, marker, seconds = APPS[kind]
    sim, bundle, app = os.environ["SIM"], "com.bakenative.bench", f"{out}/{file}"
    simctl("install", sim, app)
    installed = simctl("get_app_container", sim, bundle, "app")
    for name in pages:
        for file in ("BakeBenchIOS", f"BenchAssets/{name}/app.hbc"):
            if not filecmp.cmp(f"{app}/{file}", f"{installed}/{file}", shallow=False):
                sys.exit(f"another build is installed: {file}")
        with tempfile.TemporaryDirectory() as folder:
            log = f"{folder}/log"
            simctl("launch", "--terminate-running-process", f"--stdout={log}", f"--stderr={log}.err", sim, bundle, "-BenchBundle", name, "-BenchMode", mode, "-BenchLabel", name, "-GateExtraMs", os.environ.get("GATE_EXTRA_MS", "0"))
            hit = None
            for _ in range(seconds * 10):
                time.sleep(0.1)
                text = open(log).read() if os.path.exists(log) else ""
                hit = re.search(rf"(?m)^.*{marker}.*\n", text)
                if hit:
                    break
            if hit and os.environ.get("GATE_PICTURE"):  # after the line with the numbers
                time.sleep(1)
                simctl("io", sim, "screenshot", os.environ["GATE_PICTURE"] + f"-{name}.png")
            simctl("terminate", sim, bundle)
            if not hit:
                sys.exit(f"{name} did not report in {seconds} s\n{text[-2000:]}")
            print(name, hit[0].strip())


def rows_of(pairs):
    """{row: numbers} for the pairs [(base rows, other rows)]. The interval is a bootstrap over the pairs with a fixed seed."""
    rnd, found = random.Random(1), {}
    for row in pairs[0][0]:
        a, b = [p[0][row] for p in pairs], [p[1][row] for p in pairs]
        if None in a + b:
            found[row] = {"refused": [sum(v is None for v in side) for side in (a, b)]}
            continue
        found[row] = {"base": st.median(a), "other": st.median(b)}
        if min(a + b) == 0:
            continue  # the clock did not move: no percentage
        d = [(y / x - 1) * 100 for x, y in zip(a, b)]
        boot = sorted(st.median(rnd.choices(d, k=len(d))) for _ in range(10000))
        found[row] |= {"change": st.median(d), "low": boot[250], "high": boot[9749]}
        if row in MOST:
            own, d = random.Random(1), [y - x for x, y in zip(a, b)]  # numbers of its own: the other rows keep theirs
            boot = sorted(st.median(own.choices(d, k=len(d))) for _ in range(10000))
            found[row] |= {"more": st.median(d), "moreLow": boot[250], "moreHigh": boot[9749]}
    return found


def line(row, n, control=None, mode="compare"):
    if "refused" in n:
        return f"{row}: refused, a commit or update did no work in {n['refused'][0]} and {n['refused'][1]} runs: CANNOT ANSWER (refused)"
    text = f"{row}: {n['base']:.1f} -> {n['other']:.1f} ns"
    if row.endswith(("commits", "hostCalls")):
        text = f"{row}: {n['base']:.1f} -> {n['other']:.1f}"
    if row.endswith("Ms"):  # a percentage of a short time says little
        text = f"{row}: {n['base'] / 1e6:.2f} -> {n['other'] / 1e6:.2f} ms, {(n['other'] - n['base']) / 1e6:+.2f} ms"
    if "change" not in n:
        return f"{text}, too short for the clock: CANNOT ANSWER (clock)"
    width = n["high"] - n["low"]
    text += f", {n['change']:+.2f} % [{n['low']:+.2f}, {n['high']:+.2f}], width {width:.2f}"
    if row in MOST:
        text += ", {:+.3f} ms [{:+.3f}, {:+.3f}]".format(*(n[k] / 1e6 for k in ("more", "moreLow", "moreHigh")))
    if control is None:
        return text + ("" if mode == "prove" or steady(n) else ": CANNOT ANSWER (control)")
    answer = verdict_ns(row, n, control) if row in MOST else verdict(n, control)
    if answer == "ok" and row.endswith(("commits", "hostCalls")) and n["change"] < -LIMIT:
        answer += ", but far lower: look for lost updates"
    return f"{text}: {answer}"


def main(kind, mode, base, other, results, pairs):
    pairs = int(pairs)
    os.makedirs(results, exist_ok=True)
    name = f"{results}/{kind}-{{}}"
    control = {}
    if mode != "compare" and os.path.realpath(base) != os.path.realpath(other):
        sys.exit("control and prove compare one build with itself")
    if kind in (*TESTS, *APPS):
        text, same = settings.check(base, other, kind)
        print("\n".join(text), flush=True)
        if not same:
            sys.exit(1)
    else:
        print("\n".join(settings.mocks(base, other)), flush=True)
    if mode == "compare":
        with open(name.format("control.json")) as f:
            before = json.load(f)
        if before["pairs"] != pairs:
            sys.exit(f"the control had {before['pairs']} pairs")
        control = before["rows"]
        if kind in PROVED:
            try:
                with open(name.format("prove.json")) as f:
                    planted = json.load(f)["rows"]
            except FileNotFoundError:
                sys.exit("no prove in this folder: the planted work comes first")
            if set(planted) != set(control) or not all(map(seen, planted.values())):
                sys.exit("CANNOT ANSWER (the planted work was not seen)")
    raw = open(name.format(f"{mode}.jsonl"), "x")  # never writes over an earlier run
    good, dropped, rows, made = [], [], set(control) or None, {"base": set(), "other": set()}
    for i in range(pairs):
        got, views = {}, {}
        for side, out in (("base", base), ("other", other))[:: 1 if i % 2 == 0 else -1]:
            extra = "1" if mode == "prove" and side == "other" else "0"
            r = subprocess.run(command(kind, out), capture_output=True, text=True, env=os.environ | {"GATE_EXTRA_MS": extra, "TEST_RUNNER_GATE_EXTRA_PERCENT": str(PLANTED * int(extra))}
                               | ({"GATE_PICTURE": os.path.abspath(name.format(f"{mode}-{side}"))} if i == 0 and kind in APPS else {}))
            values = parse(kind, r.stdout + r.stderr) if r.returncode == 0 else {}
            raw.write(json.dumps({"pair": i, "side": side, "exit": r.returncode, "load": os.getloadavg()[0], "rows": values, "output": (r.stdout + r.stderr)[-4000:]}) + "\n")
            raw.flush()
            rows = rows or set(values) or None
            got[side] = values if values and set(values) == rows else None
            if got[side] and kind in PROVED:
                if set(calls(r.stdout)) != rows:
                    sys.exit(f"{side} does not say its host calls")
                made[side].add(tuple(sorted(calls(r.stdout).items())))
                if i == 0:
                    print("\n".join(f"{side}: {l}" for l in re.findall(r"(?m)^(?:PROOF|OLD) .*$", r.stdout)), flush=True)
            if got[side] and kind == "start":
                views[side] = mounted(r.stdout)
                if len(views[side]) != 2 or any(set(v) != {"viewsBeforeHermes", "adoptedNodes"} for v in views[side].values()):
                    sys.exit(f"{side} does not say what it mounted: {views[side]}")
        if len(views) == 2 and views["base"] != views["other"]:
            sys.exit(f"CANNOT ANSWER (the two sides mount other pages): {views['base']} and {views['other']}")
        bad = [s for s, v in got.items() if v is None]
        if bad:
            dropped.append((i, bad))
        else:
            good.append((got["base"], got["other"]))
    found = rows_of(good) if good else {}
    with open(name.format(f"{mode}.json"), "x") as f:
        json.dump({"pairs": pairs, "dropped": dropped, "rows": found}, f, indent=1)
    lines = [f"== {kind} {mode}: {len(good)} of {pairs} pairs, dropped {dropped or 'none'}"]
    lines += [line(r, n, control[r] if mode == "compare" else None, mode) for r, n in found.items()]
    if kind in PROVED and good:
        if any(len(m) != 1 for m in made.values()):
            sys.exit(f"CANNOT ANSWER (a side made other host calls in another run): {made}")
        first, second = (dict(*made[side]) for side in ("base", "other"))
        lines += [f"host calls of one commit, {r}: {first[r]} -> {second[r]}" + (", MORE: name the call" if second[r] > first[r] else "") for r in first]
        if mode == "prove":
            lines += [f"{r}: planted {PLANTED} %, {'seen' if seen(n) else 'NOT SEEN'}" for r, n in found.items()]
    if mode == "control":
        more = [needed(pairs, n) for n in found.values() if "change" in n]
        lines.append(f"pairs: {max(more)} for all rows, by the widest" if more and max(more) > pairs else f"pairs: {pairs} are enough for the width of all rows")
    with open(name.format(f"{mode}.txt"), "x") as f:
        f.write("\n".join(lines) + "\n")
    print("\n".join(lines))
    return 1 if dropped else 0


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["launch"] and len(a) == 3:
        sys.exit(launch(*a[1:]))
    if len(a) != 6 or a[0] not in ("scale", "perf", *TESTS, *APPS) or a[1] not in ("control", "compare", "prove") or (a[1] == "prove" and a[0] not in ("scroll", *PROVED)):
        sys.exit(__doc__)
    sys.exit(main(*a))
