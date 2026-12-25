"""The text rows of #532, two builds of build.sh against each other. See README.md.

  run.py core-visit|ios-mount|ios-scroll|android-mount|android-update|android-scroll control <old-out> <old-out> <results-dir> <pairs>
  run.py core-visit|ios-mount|ios-scroll|android-mount|android-update|android-scroll compare <old-out> <new-out> <results-dir> <pairs>
  run.py ios-mount|ios-scroll|android-mount|android-scroll starts <out> <out> <results-dir> <starts>
  run.py keep <results-dir> <new-results-dir>    the controls of the first folder, with the rows of TEXT_KINDS only

The pairs, their order, the 95 % range and the rule are those of ../gate/gate.py, which is used as it is.
core-visit needs no device, only the test binary of `core.mjs build`. ios needs SIM, the simulator's id. android needs SERIAL and FLING_JAR (tools/android-fling of keep/738-fling at d94d09280).
TEXT_KINDS, for example "wrapped", leaves the pages of the other texts out. Without it all three run.
LANES is needed for every kind: the list of the lanes on this machine, see beside.mjs. Between two pairs the run looks for programs of ours and for the owner's
cleaning job, never inside a pair. A look marks a pair and drops none. The verdict is made with all pairs and without the marked ones (twice.py).
starts: the starts of `main` for the calculated scroll, an even number, one build. Only the smallest time counts, so a marked start, also one with load, is left out:
that never makes `main` look faster than it was. Nobody sees when load ends, so after it no later start counts. It looks after each start. At least 4 have to stay, else the row is closed.
UNTIL, seconds since 1970: after it no pair and no start begins, and there is no result. run-980-ios.sh sets it.
Exit status: 0 every row is ok; 1 a pair was dropped; 3 the row is closed, and only the reason is printed; 4 a row is above 3 % or cannot answer.
"""
import contextlib, glob, io, json, os, re, shutil, subprocess, sys, time

if sys.version_info < (3, 9):
    sys.exit("Python 3.9 or newer is needed")

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "gate"))
import gate, twice

CLEANED = os.path.join(HERE, "..", "..", "bench-mini", "cleaned.py")
ROWS = {"wrapped": 1000, "fits": 500, "address": 500}
TEXTS = os.environ.get("TEXT_KINDS", "").split() or list(ROWS)
if not set(TEXTS) <= set(ROWS):
    sys.exit(f"TEXT_KINDS={os.environ['TEXT_KINDS']}: only {' '.join(ROWS)}")
MOUNT = tuple(f"text-{kind}-mount" for kind in TEXTS)
SCROLL = tuple(f"text-{kind}-scroll" for kind in TEXTS)
gate.APPS |= {
    "ios-mount": ("BakeTextIOS.app", MOUNT, "cold-norrow", "BAKE_IOS_HYDRATED ", 30),  # the mode of the gate's start: no scrolling
    "ios-scroll": ("BakeTextIOS.app", SCROLL, "coinlist", "GATE_SCROLL ", 40),
    "android-mount": MOUNT,  # android.mjs opens them
    "android-update": ("text-wrapped-update",),
    "android-scroll": SCROLL,
    "core-visit": tuple(f"text-{kind}-visit" for kind in TEXTS),
}
FEWEST_STARTS = 4  # without a mark; share.mjs asks for as many
KINDS = tuple(kind for kind in gate.APPS if "-" in kind)
views = {}  # {page: the views of its first mount}, over all runs of both sides


def problems(kind, outs, env):
    """What is missing, before the first pair. Without this check each pair is dropped, and the reason is only in the .jsonl file."""
    looks = [] if os.path.isfile(env.get("LANES", "")) else ["LANES is not a file: the list of the lanes, see beside.mjs"]
    looks += [] if shutil.which("node") else ["node is not in PATH"]
    if kind == "core-visit":
        return looks + [f"{out}/{file} is missing: run core.mjs build" for out in outs for file in ("commit", "text-visit") if not os.path.exists(f"{out}/{file}")]
    ios = kind.startswith("ios")
    app = "BakeTextIOS.app" if ios else "text.apk"
    found = looks + [f"{out}/{file} is missing: run build.sh" for out in outs for file in ("commit", app) if not os.path.exists(f"{out}/{file}")]
    found += [f"{name} is not set" for name in (("SIM",) if ios else ("SERIAL", "FLING_JAR")) if not env.get(name)]
    if env.get("FLING_JAR") and not ios and not os.path.isfile(env["FLING_JAR"]):
        found.append(f"FLING_JAR={env['FLING_JAR']} is not a file")
    return found + [f"{tool} is not in PATH" for tool in ("xcrun" if ios else "adb",) if not shutil.which(tool)]


def not_ready(kind, env):
    """The simulator or device has to run already."""
    if kind == "core-visit":
        return None
    if kind.startswith("ios"):
        said = subprocess.run(["xcrun", "simctl", "list", "devices", "booted"], capture_output=True, text=True).stdout
        return None if env["SIM"] in said else f"the simulator {env['SIM']} is not booted"
    said = subprocess.run(["adb", "-s", env["SERIAL"], "get-state"], capture_output=True, text=True).stdout
    return None if said.strip() == "device" else f"adb does not reach {env['SERIAL']}"


def command(kind, out):
    if kind == "core-visit":
        return [f"{out}/text-visit", "--exact", "time_of_a_visit", "--ignored", "--nocapture", "--test-threads=1"]
    if kind.startswith("ios"):
        return [sys.executable, os.path.abspath(__file__), "launch", kind, out]
    return ["node", f"{HERE}/android.mjs", kind.split("-")[1], os.environ["SERIAL"], f"{out}/text.apk", os.environ["FLING_JAR"], *gate.APPS[kind]]


def parse(kind, text):
    """{row: ns}, or {} when a page did not do the work that is timed: the pair is dropped then."""
    found = {}
    for page, line in re.findall(r"(?m)^(text-\S+) (.*)$", text):
        fields = dict(f.split("=", 1) for f in line.split() if "=" in f)
        if kind == "core-visit":
            if page in gate.APPS[kind]:  # the binary always times all three texts
                found |= {f"{page} {name}": float(fields[name]) for name in ("visitNs", "stepNs")}
            continue
        if kind.endswith("update"):
            found[f"{page} updateMs"] = float(fields["updateMs"]) * 1e6
            continue
        if kind.endswith("scroll"):
            if fields.get("steps", "480") != "480" or fields.get("distance", "9600") != "9600" or fields.get("commits") == "0":
                return {}  # iOS: not the whole scroll, or a list that mounted no row on the way
            found[f"{page} mainCpuMs"] = float(fields["mainCpuMs"]) * 1e6
            continue
        mounted = int(fields.get("viewsBeforeHermes") or fields["views"])
        if fields.get("baked", "true") != "true" or fields.get("viewsCreatedOnAdopt", "0") != "0" or mounted < ROWS[page.split("-")[1]]:
            return {}  # the first screen did not have all rows
        if views.setdefault(page, mounted) != mounted:
            sys.exit(f"CANNOT ANSWER ({page} mounts {views[page]} views in one run and {mounted} in another)")
        found[f"{page} firstCommitMs"] = float(fields["firstCommitMs"]) * 1e6
    return found


def printed_by(*words):
    r = subprocess.run(words, capture_output=True, text=True)
    if r.returncode:
        sys.exit(f"STOPPED, no result: {r.stderr[-500:]}")
    return r.stdout.strip()


class Looks:
    """What ran beside the pairs. beside.mjs keeps its looks in `state`; the marks of the cleaning job are kept here."""

    def __init__(self, state, lanes):
        self.state, self.lanes = state, lanes
        self.pairs, self.cleaning, self.said = 0, set(), []
        self.written = printed_by(sys.executable, CLEANED, "changed")
        self.look()

    def look(self):
        printed_by("node", f"{HERE}/beside.mjs", "look", self.state, self.lanes)

    def after_pair(self):
        self.pairs += 1
        self.written, *mark = printed_by(sys.executable, CLEANED, "beside", self.written, str(self.pairs)).split("\n")
        if mark:
            self.cleaning.add(self.pairs)
            self.said += mark
        self.look()

    def marks(self):
        found = json.loads(printed_by("node", f"{HERE}/beside.mjs", "marks", self.state, str(self.pairs)))
        if found["looks"] != self.pairs:
            sys.exit(f"STOPPED, no result: {found['looks']} looks for {self.pairs} pairs")
        return {"pairs": sorted(self.cleaning | set(found["pairs"])), "load": found["load"], "unknown": found["unknown"], "loadFrom": found["loadFrom"]}

    def standing(self, *sides):
        """How many starts of the standing services fell in each side. `sides`: the one that ran last in pair 1, 2, ...: the gate turns the order after each pair."""
        return printed_by("node", f"{HERE}/beside.mjs", "starts", self.state, *sides)


def between_pairs(command, after_pair, runs=2):
    """The command, with a look before each pair but the first one. It never looks between the two sides of a pair. `runs`: 1 for starts, which have no sides."""
    calls = 0

    def looked(kind, out):
        nonlocal calls
        if calls and calls % runs == 0:
            if time.time() > float(os.environ.get("UNTIL") or "inf"):
                sys.exit(f"STOPPED, no result: the time is over after {calls // runs} pairs or starts")
            after_pair()
        calls += 1
        return command(kind, out)

    return looked


def pairs_of(file):
    """[(rows of the first side, rows of the other)] of a run without a dropped pair, in the order of the pairs."""
    found = {}
    with open(file) as f:
        for one in map(json.loads, f):
            found.setdefault(one["pair"], {})[one["side"]] = one["rows"]
    return [(found[pair]["base"], found[pair]["other"]) for pair in sorted(found)]


def judged(pairs, control):
    """For twice.py: the gate's own rule for the pairs that `keep` lets through. `control`: the rows of the control, or None for a control."""

    def answer(row, n):
        if "change" not in n:
            return "CANNOT ANSWER (clock)"
        if control is None:
            return "ok" if gate.steady(n) else "CANNOT ANSWER (control)"
        return gate.verdict(n, control[row])

    def judge(keep):
        rows = gate.rows_of([pair for number, pair in enumerate(pairs, 1) if keep(number)])
        return {"answer": {row: answer(row, n) for row, n in rows.items()}, "rows": rows}

    return judge


def each_text(rows):
    """The change in µs for one text of a mount page, with its 95 % range. The report to the audit needs it when a row is above 3 %."""
    lines = []
    for row, n in rows.items():
        if row.endswith("firstCommitMs") and "change" in n:
            middle, low, high = (n["base"] * n[key] / 100 / 1e3 / ROWS[row.split("-")[1]] for key in ("change", "low", "high"))
            lines.append(f"{row}: {middle:+.2f} µs for each text [{low:+.2f}, {high:+.2f}]")
    return lines


def starts(kind, out, results, wanted):
    """The starts of one build, in the order they ran, and which of them count. share.mjs reads both files."""
    name, wanted = f"{results}/{kind}", int(wanted)
    os.makedirs(results, exist_ok=True)
    state = f"{name}-control-beside.json"
    if os.path.exists(state):
        sys.exit(f"{state} is there: a run is not repeated in its folder")
    if wanted % 2 or wanted < FEWEST_STARTS:
        sys.exit(f"{wanted} starts: an even number from {FEWEST_STARTS} on")
    looks = Looks(state, os.environ["LANES"])
    gate.command, gate.parse = between_pairs(command, looks.after_pair, runs=1), parse
    with contextlib.redirect_stdout(io.StringIO()):  # its table compares two sides, and here is only one
        dropped = gate.main(kind, "control", out, out, results, wanted // 2)
    looks.after_pair()
    marks = looks.marks()
    before = marks["loadFrom"] or wanted + 1
    used = [number for number in range(1, wanted + 1) if number not in marks["pairs"] and number < before]
    closed = None
    if dropped:
        closed = f"CANNOT ANSWER: a start failed, the reason is in {name}-control.jsonl"
    elif marks["unknown"]:
        closed = "CANNOT ANSWER: a look failed. To the audit"
    elif len(used) < FEWEST_STARTS:
        closed = f"CANNOT ANSWER: only {len(used)} of {wanted} starts have no mark, not {FEWEST_STARTS}. To the audit"
    with open(f"{name}-starts.json", "x") as f:
        json.dump({"closed": closed, "used": used, "marked": marks["pairs"], "load": marks["load"], "cleaning": looks.said}, f, indent=1)
    lines = looks.said + [looks.standing("main")]
    if closed:
        lines += [closed, f"no numbers. They are in {name}-control.jsonl"]
    else:
        with open(f"{name}-control.jsonl") as f:
            rows = [json.loads(line)["rows"] for line in f]
        out_of_it = [number for number in range(1, wanted + 1) if number not in used]
        left = f", without the marked ones {out_of_it}{' (load ran)' if marks['load'] else ''}" if out_of_it else ""
        lines.append(f"== {kind}: {len(used)} of {wanted} starts count{left}")
        lines += [f"{row}: smallest {min(rows[number - 1][row] for number in used) / 1e6:.2f} ms" for row in rows[0]]
    print("\n".join(lines), flush=True)
    return (1 if dropped else 3) if closed else 0


def main(kind, mode, base, other, results, pairs):
    name = f"{results}/{kind}-{mode}"
    os.makedirs(results, exist_ok=True)
    state = f"{name}-beside.json"
    if os.path.exists(state):
        sys.exit(f"{state} is there: a run is not repeated in its folder")
    control = None
    if mode == "compare":
        with open(f"{results}/{kind}-control-twice.json") as f:
            closed = json.load(f)["closed"]
        if closed:
            sys.exit(f"the control is closed: {closed}")
        with open(f"{results}/{kind}-control.json") as f:
            control = json.load(f)["rows"]
    looks, said = Looks(state, os.environ["LANES"]), io.StringIO()
    gate.command, gate.parse = between_pairs(command, looks.after_pair), parse
    # The gate's numbers wait until it is known that somebody may see them.
    with contextlib.redirect_stdout(said):
        dropped = gate.main(kind, mode, base, other, results, pairs)
    looks.after_pair()
    if dropped:
        found = {"closed": f"CANNOT ANSWER: a pair was dropped, the reason is in {name}.jsonl"}
    else:
        found = twice.judged_twice(looks.marks(), looks.pairs, judged(pairs_of(f"{name}.jsonl"), control))
    closed = found.get("closed")
    with open(f"{name}-twice.json", "x") as f:
        json.dump({"closed": closed, "said": found.get("said"), "cleaning": looks.said, "answer": found["all"]["answer"] if not closed else None}, f, indent=1)
    print("\n".join(looks.said + [looks.standing("other", "base")] + ([closed, f"no numbers. They are in {name}.txt"] if closed else [said.getvalue().strip(), *each_text(found["all"]["rows"]), found["said"]])), flush=True)
    if closed:
        return 1 if dropped else 3
    return 0 if set(found["all"]["answer"].values()) == {"ok"} else 4


def keep(source, target):
    """A comparison of fewer texts needs a control with just their rows: the gate drops a pair with other rows."""
    os.makedirs(target, exist_ok=True)
    for file in sorted(glob.glob(f"{source}/*-control.json")):
        with open(file) as f:
            control = json.load(f)
        control["rows"] = {row: n for row, n in control["rows"].items() if row.split("-")[1] in TEXTS}
        with open(f"{target}/{os.path.basename(file)}", "x") as f:
            json.dump(control, f, indent=1)
        shutil.copyfile(file.replace(".json", "-twice.json"), f"{target}/{os.path.basename(file)}".replace(".json", "-twice.json"))


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["launch"] and len(a) == 3:
        sys.exit(gate.launch(*a[1:]))
    if a[:1] == ["keep"] and len(a) == 3:
        sys.exit(keep(*a[1:]))
    if len(a) != 6 or a[0] not in KINDS or a[1] not in ("control", "compare", "starts"):
        sys.exit(__doc__)
    if a[1] == "starts" and os.path.realpath(a[2]) != os.path.realpath(a[3]):
        sys.exit("starts: one build")
    wrong = problems(a[0], a[2:4], os.environ) or [not_ready(a[0], os.environ)]
    if any(wrong):
        sys.exit("\n".join(wrong))
    for out in a[2:4]:
        with open(f"{out}/commit") as f:
            print(out, "is", f.read().strip())
    sys.exit(starts(a[0], a[2], *a[4:]) if a[1] == "starts" else main(*a))
