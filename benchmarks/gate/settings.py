"""settings.py <out A> <out B> ios|boxes|text|start|scroll : prints the settings both sides of an iOS row run with and stops (exit 1) when they differ.
Every key of the test run file is compared, so a new variable needs no change here. Only names of folders may differ (FOLDER)."""
import difflib, glob, gzip, hashlib, os, plistlib, re, subprocess, sys

FOLDER = ("BlueprintProviderRelativePath", "ContainerInfo/ContainerName")  # the name of the checkout, no setting
# What the compiler leaves in a program that is built to be watched, by section or linked library.
WATCH = {"code coverage": ("__llvm_prf", "__llvm_covmap"), "a sanitizer": ("libclang_rt.", "__asan_", "__tsan_", "__ubsan_"),
         "Main Thread Checker": ("libMainThreadChecker",), "guarded malloc": ("libgmalloc",)}
TESTS = ("ios", "boxes", "text", "kerning")  # programs of xcodebuild, each in the folder of its name
APP = {"start": "BakeBenchIOS.app", "scroll": "BakeScrollIOS.app"}


def flat(o, path=""):
    if isinstance(o, dict):
        for k, v in o.items():
            yield from flat(v, f"{path}/{k}")
        if not o:
            yield path, "{}"
    elif isinstance(o, list):
        for i, v in enumerate(o):
            yield from flat(v, f"{path}[{i}]")
    else:
        yield path, repr(o)


def read(path):
    with open(path, "rb") as f:
        return {k: v for k, v in flat(plistlib.load(f)) if not k.endswith(FOLDER)}


def watched(program):
    text = "".join(subprocess.run(["otool", flag, program], capture_output=True, text=True, check=True).stdout for flag in ("-l", "-L"))
    return {f"program/{what}": "yes" if any(m in text for m in marks) else "no" for what, marks in WATCH.items()}


def one(pattern):
    found = glob.glob(pattern)
    if len(found) != 1:
        sys.exit(f"SETTINGS: {len(found)} files for {pattern}")
    return found[0]


TOOLS = {"builtin-Swift-Compilation -- ": "swift", "builtin-SwiftDriver -- ": "swift", "/usr/bin/clang ": "clang"}


def commands(log):
    """The real compiler and linker commands of one build log, one entry per module or file. A path is cut to its last part, so the folder does not count."""
    found = {}
    for line in re.split(r"[\r\n]", log):
        line = line.strip()
        tool = next((t for mark, t in TOOLS.items() if mark in line[:200]), None)
        if not tool:
            continue
        # "[-@=]" before a path stays: -I/a/b becomes -Ib.
        line = re.sub(r"-(working-directory|package-name)(\s+|=)\S+", "", line)  # the checkout itself, and its folder name
        words = [re.sub(r"(?:\\?/[^/\s]+)*/([^/\s]*)$", r"\1", w) for w in line.replace("\\=", "=").split()]
        after = lambda flag: words[words.index(flag) + 1] if flag in words[:-1] else ""
        name = after("-module-name") or after("-c") or after("-o")
        found.setdefault(f"{tool}/{name}", " ".join(sorted(set(words))))
    return found


def built(out, kind):
    logs = glob.glob(f"{out}/{kind}/Logs/Build/*.xcactivitylog")
    found = {}
    for path in logs:
        with gzip.open(path, "rt", errors="replace") as f:
            found |= commands(f.read())
    swift = [v for k, v in found.items() if k.startswith("swift/")]
    if not swift:
        sys.exit(f"SETTINGS: no compiler command in the build log of {out}/{kind}")
    with open(f"{out}/{kind}.rust") as f:
        rust = {f"rust/{i:02}": line.strip() for i, line in enumerate(f)}
    slow = any("-Onone" in v.split() or "-O" not in v.split() for v in swift)
    return {f"build/{k}": v for k, v in found.items()} | rust | {"program/code that is not optimised": "yes" if slow else "no"}


def settings(out, kind):
    return started(out, kind) | built(out, kind)


def started(out, kind):
    if kind in TESTS:
        products = f"{out}/{kind}/Build/Products"
        return read(one(f"{products}/*.xctestrun")) | watched(one(f"{products}/*/BakeNativeKitTests.xctest/BakeNativeKitTests"))
    app = f"{out}/{APP[kind]}"
    # `simctl launch` gives the app only variables with this prefix; both sides get them from the same shell.
    shell = {f"environment/{k}": v for k, v in os.environ.items() if k.startswith("SIMCTL_CHILD_")}
    return read(f"{app}/Info.plist") | watched(one(f"{app}/BakeBenchIOS")) | shell


def differences(a, b):
    """One line per setting that differs. Of a build command only the words that one side alone has."""
    bad = []
    for k in sorted(a.keys() | b.keys()):
        x, y = a.get(k, "not set"), b.get(k, "not set")
        if x == y:
            continue
        if k.startswith("build/"):
            x, y = (" ".join(w for w in p.split() if w not in q.split()) or "nothing" for p, q in ((x, y), (y, x)))
        bad.append(f"{k}: {x} | {y}")
    return bad


def shown(k, v):
    """What of one setting is worth a line in the result."""
    if k.startswith("build/swift/"):
        return " ".join(w for w in v.split() if w.startswith(("-O", "-D", "-g", "-whole", "-enable-testing", "-sanitize", "-profile")))
    return v if k.startswith(("program/", "rust/")) or any(w in k for w in ("nvironment", "rgument", "Diagnostic", "Sanitizer")) else None


def check(a, b, kind):
    """The lines to print, and whether both sides have the same settings and no watched program."""
    a, b = settings(a, kind), settings(b, kind)
    bad = differences(a, b)
    lines = [f"  {k} = {shown(k, v)}" for k, v in sorted(a.items()) if shown(k, v) is not None]
    on = sorted(k for k in a if k.startswith("program/") and a[k] == "yes") if not bad else []
    return ([f"settings of the first side ({kind}):", *lines, *(f"SETTINGS DIFFER, first | second: {d}" for d in bad), *(f"SETTINGS: both sides run with {k[8:]}" for k in on),
             "settings: the same on both sides" if not bad and not on else "NOT STARTED: settings"], not bad and not on)


def mocks(a, b):
    """The lines of a core row about the stand-in host of both sides. Another one is named and does not stop the run."""
    sides = []
    for out in (a, b):
        found = {os.path.basename(p): open(p, "rb").read() for p in glob.glob(f"{out}/mock/*.rs")}
        if not found:
            sys.exit(f"SETTINGS: {out} does not hold its mock host, build it again")
        sides.append(found)
    digest = [hashlib.sha256(b"".join(k.encode() + side[k] for k in sorted(side))).hexdigest()[:12] for side in sides]
    if sides[0] == sides[1]:
        return [f"mock host: the same on both sides, {digest[0]}"]
    lines = [f"MOCK HOST DIFFERS: {digest[0]} | {digest[1]}, so a change of these rows can come from the bench"]
    for name in sorted(sides[0].keys() | sides[1].keys()):
        old, new = (side.get(name, b"").decode().splitlines() for side in sides)
        if old != new:
            lines += [f"  {name}: {l}" for l in difflib.unified_diff(old, new, "first", "second", n=0, lineterm="")]
    return lines


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[3] not in (*TESTS, *APP):
        sys.exit(__doc__)
    text, ok = check(*sys.argv[1:])
    print("\n".join(text))
    sys.exit(not ok)
