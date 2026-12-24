"""The text rows of #532, two builds of build.sh against each other. See README.md.

  run.py core-visit|ios-mount|ios-scroll|android-mount|android-update|android-scroll control <old-out> <old-out> <results-dir> <pairs>
  run.py core-visit|ios-mount|ios-scroll|android-mount|android-update|android-scroll compare <old-out> <new-out> <results-dir> <pairs>
  run.py keep <results-dir> <new-results-dir>    the controls of the first folder, with the rows of TEXT_KINDS only

The pairs, their order, the 95 % range and the rule are those of ../gate/gate.py, which is used as it is.
core-visit needs no device, only the test binary of `core.mjs build`. ios needs SIM, the simulator's id. android needs SERIAL and FLING_JAR (tools/android-fling of keep/738-fling at d94d09280).
TEXT_KINDS, for example "wrapped", leaves the pages of the other texts out. Without it all three run.
"""
import glob, json, os, re, shutil, subprocess, sys

if sys.version_info < (3, 9):
    sys.exit("Python 3.9 or newer is needed")

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "gate"))
import gate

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
KINDS = tuple(kind for kind in gate.APPS if "-" in kind)
views = {}  # {page: the views of its first mount}, over all runs of both sides


def problems(kind, outs, env):
    """What is missing, before the first pair. Without this check each pair is dropped, and the reason is only in the .jsonl file."""
    if kind == "core-visit":
        return [f"{out}/{file} is missing: run core.mjs build" for out in outs for file in ("commit", "text-visit") if not os.path.exists(f"{out}/{file}")]
    ios = kind.startswith("ios")
    app = "BakeTextIOS.app" if ios else "text.apk"
    found = [f"{out}/{file} is missing: run build.sh" for out in outs for file in ("commit", app) if not os.path.exists(f"{out}/{file}")]
    found += [f"{name} is not set" for name in (("SIM",) if ios else ("SERIAL", "FLING_JAR")) if not env.get(name)]
    if env.get("FLING_JAR") and not ios and not os.path.isfile(env["FLING_JAR"]):
        found.append(f"FLING_JAR={env['FLING_JAR']} is not a file")
    return found + [f"{tool} is not in PATH" for tool in (("xcrun",) if ios else ("adb", "node")) if not shutil.which(tool)]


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


def keep(source, target):
    """A comparison of fewer texts needs a control with just their rows: the gate drops a pair with other rows."""
    os.makedirs(target, exist_ok=True)
    for file in sorted(glob.glob(f"{source}/*-control.json")):
        with open(file) as f:
            control = json.load(f)
        control["rows"] = {row: n for row, n in control["rows"].items() if row.split("-")[1] in TEXTS}
        with open(f"{target}/{os.path.basename(file)}", "x") as f:
            json.dump(control, f, indent=1)


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["launch"] and len(a) == 3:
        sys.exit(gate.launch(*a[1:]))
    if a[:1] == ["keep"] and len(a) == 3:
        sys.exit(keep(*a[1:]))
    if len(a) != 6 or a[0] not in KINDS or a[1] not in ("control", "compare"):
        sys.exit(__doc__)
    wrong = problems(a[0], a[2:4], os.environ) or [not_ready(a[0], os.environ)]
    if any(wrong):
        sys.exit("\n".join(wrong))
    for out in a[2:4]:
        with open(f"{out}/commit") as f:
            print(out, "is", f.read().strip())
    gate.command, gate.parse = command, parse
    sys.exit(gate.main(*a))
