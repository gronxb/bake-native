"""The text rows of #532, two builds of build.sh against each other. See README.md.

  run.py ios-mount|ios-scroll|android-mount|android-update|android-scroll control <old-out> <old-out> <results-dir> <pairs>
  run.py ios-mount|ios-scroll|android-mount|android-update|android-scroll compare <old-out> <new-out> <results-dir> <pairs>

The pairs, their order, the 95 % range and the rule are those of ../gate/gate.py, which is used as it is.
ios needs SIM, the simulator's id. android needs SERIAL and FLING_JAR (tools/android-fling of keep/738-fling at d94d09280).
"""
import os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "gate"))
import gate

ROWS = {"wrapped": 1000, "fits": 500, "address": 500}
MOUNT = tuple(f"text-{kind}-mount" for kind in ROWS)
SCROLL = tuple(f"text-{kind}-scroll" for kind in ROWS)
gate.APPS |= {
    "ios-mount": ("BakeTextIOS.app", MOUNT, "cold-norrow", "BAKE_IOS_HYDRATED ", 30),  # the mode of the gate's start: no scrolling
    "ios-scroll": ("BakeTextIOS.app", SCROLL, "coinlist", "GATE_SCROLL ", 40),
    "android-mount": MOUNT,  # android.mjs opens them
    "android-update": ("text-wrapped-update",),
    "android-scroll": SCROLL,
}
KINDS = tuple(kind for kind in gate.APPS if "-" in kind)
views = {}  # {page: the views of its first mount}, over all runs of both sides


def command(kind, out):
    if kind.startswith("ios"):
        return [sys.executable, os.path.abspath(__file__), "launch", kind, out]
    return ["node", f"{HERE}/android.mjs", kind.split("-")[1], os.environ["SERIAL"], f"{out}/text.apk", os.environ["FLING_JAR"], *gate.APPS[kind]]


def parse(kind, text):
    """{row: ns}, or {} when a page did not do the work that is timed: the pair is dropped then."""
    found = {}
    for page, line in re.findall(r"(?m)^(text-\S+) (.*)$", text):
        fields = dict(f.split("=", 1) for f in line.split() if "=" in f)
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


if __name__ == "__main__":
    a = sys.argv[1:]
    if a[:1] == ["launch"] and len(a) == 3:
        sys.exit(gate.launch(*a[1:]))
    if len(a) != 6 or a[0] not in KINDS or a[1] not in ("control", "compare"):
        sys.exit(__doc__)
    for out in a[2:4]:
        with open(f"{out}/commit") as f:
            print(out, "is", f.read().strip())
    gate.command, gate.parse = command, parse
    sys.exit(gate.main(*a))
