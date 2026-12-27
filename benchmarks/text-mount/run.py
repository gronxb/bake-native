"""The text rows of #532, two builds of build.sh against each other. See README.md.

  run.py ios-mount|ios-scroll|android-mount|android-update|android-keep|android-remount|android-scroll control <old-out> <old-out> <results-dir> <pairs>
  run.py ios-mount|ios-scroll|android-mount|android-update|android-keep|android-remount|android-scroll compare <old-out> <new-out> <results-dir> <pairs>
  run.py read <kind> control|compare <results-dir> [--decided]    the result again, nothing runs

The pairs, their order, the 95 % range and the rule are those of ../gate/gate.py, which is used as it is.
ios needs SIM, the simulator's id. android needs SERIAL and FLING_JAR (tools/android-fling of keep/738-fling at d94d09280).
TEXT_KINDS, for example "wrapped", leaves the pages of the other texts out. Without it wrapped, fits and address run.
"wrapped pieces styles clamped" are the four kinds of rules-ellipsis.md. They have mount, update and keep pages; only wrapped can scroll.
"kerned repeated" are the two of rules-kerning.md, with mount and update pages.
REMOUNT_PAGES, for example "text-label-remount", does the same for the two pages of android-remount.
android needs LANES too: the list of the lanes on this machine, see beside.mjs. What of ours ran beside the row is the first line of the result.
If something did, a run and `read` print only that line and end with 3. --decided is for after the audit's decision: then the numbers come too.
MIN_FREE_MIB, for example 31000: below it the row stops between two pairs, without a table. Nothing else has to watch the disk or the load.
"""
import contextlib, io, os, re, shutil, subprocess, sys

if sys.version_info < (3, 9):
    sys.exit("Python 3.9 or newer is needed")

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "gate"))
import gate

ROWS = {"wrapped": 1000, "fits": 500, "address": 500, "pieces": 1000, "styles": 1000, "clamped": 1000, "kerned": 1000, "repeated": 1000}
IN_PIECES = ("pieces", "styles", "clamped", "kerned", "repeated")
TEXTS = os.environ.get("TEXT_KINDS", "").split() or [kind for kind in ROWS if kind not in IN_PIECES]
if not set(TEXTS) <= set(ROWS):
    sys.exit(f"TEXT_KINDS={os.environ['TEXT_KINDS']}: only {' '.join(ROWS)}")
MOUNT = tuple(f"text-{kind}-mount" for kind in TEXTS)
SCROLL = tuple(f"text-{kind}-scroll" for kind in TEXTS if kind not in IN_PIECES)
UPDATE = tuple(f"text-{kind}-update" for kind in TEXTS if kind == "wrapped" or kind in IN_PIECES)
KEEP = tuple(page.replace("-update", "-keep") for page in UPDATE if page.split("-")[1] not in ("kerned", "repeated"))
REMOUNT = tuple(os.environ.get("REMOUNT_PAGES", "text-label-remount text-wrapped-remount").split())
if not REMOUNT or not set(REMOUNT) <= {"text-label-remount", "text-wrapped-remount"}:
    sys.exit(f"REMOUNT_PAGES={os.environ['REMOUNT_PAGES']}: only text-label-remount text-wrapped-remount")
gate.APPS |= {
    "ios-mount": ("BakeTextIOS.app", MOUNT, "cold-norrow", "BAKE_IOS_HYDRATED ", 30),  # the mode of the gate's start: no scrolling
    "ios-scroll": ("BakeTextIOS.app", SCROLL, "coinlist", "GATE_SCROLL ", 40),
    "android-mount": MOUNT,  # android.mjs opens them
    "android-update": UPDATE,
    "android-keep": KEEP,
    "android-remount": REMOUNT,
    "android-scroll": SCROLL,
}
KINDS = tuple(kind for kind in gate.APPS if "-" in kind)
views = {}  # {page: the views of its first mount}, over all runs of both sides


def problems(kind, outs, env):
    """What is missing, before the first pair. Without this check each pair is dropped, and the reason is only in the .jsonl file."""
    ios = kind.startswith("ios")
    app = "BakeTextIOS.app" if ios else "text.apk"
    found = [f"{out}/{file} is missing: run build.sh" for out in outs for file in ("commit", app) if not os.path.exists(f"{out}/{file}")]
    found += [f"{name} is not set" for name in (("SIM",) if ios else ("SERIAL", "FLING_JAR", "LANES")) if not env.get(name)]
    if env.get("FLING_JAR") and not ios and not os.path.isfile(env["FLING_JAR"]):
        found.append(f"FLING_JAR={env['FLING_JAR']} is not a file")
    return found + [f"{tool} is not in PATH" for tool in (("xcrun",) if ios else ("adb", "node")) if not shutil.which(tool)]


def not_ready(kind, env):
    """The simulator or device has to run already."""
    if kind.startswith("ios"):
        said = subprocess.run(["xcrun", "simctl", "list", "devices", "booted"], capture_output=True, text=True).stdout
        return None if env["SIM"] in said else f"the simulator {env['SIM']} is not booted"
    said = subprocess.run(["adb", "-s", env["SERIAL"], "get-state"], capture_output=True, text=True).stdout
    return None if said.strip() == "device" else f"adb does not reach {env['SERIAL']}"


def command(kind, out):
    if kind.startswith("ios"):
        return [sys.executable, os.path.abspath(__file__), "launch", kind, out]
    return ["node", f"{HERE}/android.mjs", kind.split("-")[1], os.environ["SERIAL"], f"{out}/text.apk", os.environ["FLING_JAR"], *gate.APPS[kind]]


def free_mib():
    disk = os.statvfs(os.path.expanduser("~"))
    return disk.f_bavail * disk.f_frsize >> 20


CLEAN = "nothing of ours was seen beside it"


def beside(state, lanes, *inside):
    """The line of beside.mjs: what of ours was seen since the first look with this state. "inside" is for a look between the two sides of a pair."""
    look = subprocess.run(["node", f"{HERE}/beside.mjs", "look", state, lanes, *inside], capture_output=True, text=True)
    if look.returncode:
        sys.exit(f"STOPPED, no result: {look.stderr[-500:]}")
    return look.stdout.strip()


def last_line(ours, before):
    """The line at the end, also of a row that broke off. `before` is the line of the last look that worked."""
    try:
        return ours()
    except (SystemExit, OSError):
        return "NOT KNOWN what ran beside its end: the last look failed" + (f"; before that: {before}" if before else "")


def printed(line, numbers, file, decided):
    """With an alarm there are no numbers, until the audit has decided and --decided says so."""
    if numbers and line and not line.startswith(CLEAN) and not decided:
        return f"{line}\nno numbers before the audit has decided. They are in {file}"
    return "\n".join(text for text in (line, numbers) if text)


def between_pairs(command, note, limit, free=free_mib, load=os.getloadavg, ours=lambda *inside: ""):
    """The command, with a look at load, free space and our own programs before each pair. Between its two sides it looks at our programs only."""
    calls = 0

    def looked(kind, out):
        nonlocal calls
        if calls % 2 == 0:
            seen = ours() if calls == 0 else None  # the first look can wait, so load and space are read after it
            now, busy = free(), load()[0]  # later the load comes first: the look at our programs starts two programs itself
            seen = ours() if seen is None else seen
            note("; ".join(part for part in (f"pair {calls // 2} load {busy:.2f} free {now} MiB", seen) if part))
            if now < limit:
                sys.exit(f"STOPPED before pair {calls // 2}: {now} MiB free, the limit is {limit}. No result.")
        else:
            ours("inside")
        calls += 1
        return command(kind, out)

    return looked


def parse(kind, text):
    """{row: ns}, or {} when a page did not do the work that is timed: the pair is dropped then."""
    found = {}
    for page, line in re.findall(r"(?m)^(text-\S+) (.*)$", text):
        fields = dict(f.split("=", 1) for f in line.split() if "=" in f)
        if kind.endswith(("update", "keep")):
            found[f"{page} updateMs"] = float(fields["updateMs"]) * 1e6
            continue
        if kind.endswith("remount"):
            found[f"{page} remountMs"] = float(fields["remountMs"]) * 1e6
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


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["launch"] and len(a) == 3:
        sys.exit(gate.launch(*a[1:]))
    if a[:1] == ["read"] and len(a) in (4, 5) and a[4:] in ([], ["--decided"]):
        name = f"{a[3]}/{a[1]}-{a[2]}"
        with open(f"{name}-beside.txt") as f, open(f"{name}.txt") as g:
            line, numbers = f.read().strip(), g.read().strip()
        print(printed(line, numbers, f"{name}.txt", a[4:] == ["--decided"]))
        sys.exit(3 if line and not line.startswith(CLEAN) and not a[4:] else 0)
    if len(a) != 6 or a[0] not in KINDS or a[1] not in ("control", "compare"):
        sys.exit(__doc__)
    wrong = problems(a[0], a[2:4], os.environ) or [not_ready(a[0], os.environ)]
    if any(wrong):
        sys.exit("\n".join(wrong))
    for out in a[2:4]:
        with open(f"{out}/commit") as f:
            print(out, "is", f.read().strip())
    os.makedirs(a[4], exist_ok=True)

    def note(line):
        with open(f"{a[4]}/{a[0]}-{a[1]}-host.txt", "a") as f:
            f.write(line + "\n")

    name = f"{a[4]}/{a[0]}-{a[1]}"
    state = f"{name}-beside.json"
    for file in (state, f"{name}-beside.txt"):
        if os.path.exists(file):
            sys.exit(f"{file} is there: a run is not repeated in its folder")
    seen = [""]

    def ours(*inside):
        if a[0].startswith("android"):
            seen[0] = beside(state, os.environ["LANES"], *inside)
        return seen[0]

    gate.command, gate.parse = between_pairs(command, note, int(os.environ.get("MIN_FREE_MIB", "0")), ours=ours), parse
    said, done = io.StringIO(), 1
    try:
        with contextlib.redirect_stdout(said):
            done = gate.main(*a)
    finally:  # first what ran beside it, also when the row broke off; the error that ended it stays the reason
        line = last_line(ours, seen[0]) if os.path.exists(state) else seen[0]
        with open(f"{name}-beside.txt", "x") as f:
            f.write(line + "\n")
        print(printed(line, said.getvalue().strip(), f"{name}.txt", False), flush=True)
    sys.exit(3 if line and not line.startswith(CLEAN) else done)
