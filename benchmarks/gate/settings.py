"""settings.py <out A> <out B> ios|start|scroll : prints the settings both sides of an iOS row run with and stops (exit 1) when they differ.
Every key of the test run file is compared, so a new variable needs no change here. Only names of folders may differ (FOLDER)."""
import glob, os, plistlib, subprocess, sys

FOLDER = ("BlueprintProviderRelativePath", "ContainerInfo/ContainerName")  # the name of the checkout, no setting
# What the compiler leaves in a program that is built to be watched, by section or linked library.
WATCH = {"code coverage": ("__llvm_prf", "__llvm_covmap"), "a sanitizer": ("libclang_rt.", "__asan_", "__tsan_", "__ubsan_"),
         "Main Thread Checker": ("libMainThreadChecker",), "guarded malloc": ("libgmalloc",)}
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


def settings(out, kind):
    if kind == "ios":
        products = f"{out}/ios/Build/Products"
        return read(one(f"{products}/*.xctestrun")) | watched(one(f"{products}/*/BakeNativeKitTests.xctest/BakeNativeKitTests"))
    app = f"{out}/{APP[kind]}"
    # `simctl launch` gives the app only variables with this prefix; both sides get them from the same shell.
    shell = {f"environment/{k}": v for k, v in os.environ.items() if k.startswith("SIMCTL_CHILD_")}
    return read(f"{app}/Info.plist") | watched(one(f"{app}/BakeBenchIOS")) | shell


def differences(a, b):
    return [f"{k}: {a.get(k, 'not set')} | {b.get(k, 'not set')}" for k in sorted(a.keys() | b.keys()) if a.get(k) != b.get(k)]


def check(a, b, kind):
    """The lines to print, and whether both sides have the same settings and no watched program."""
    a, b = settings(a, kind), settings(b, kind)
    bad = differences(a, b)
    lines = [f"  {k} = {v}" for k, v in sorted(a.items()) if "nvironment" in k or "rgument" in k or "Diagnostic" in k or "Sanitizer" in k or k.startswith("program/")]
    on = sorted(k for k in a if k.startswith("program/") and a[k] == "yes") if not bad else []
    return ([f"settings of the first side ({kind}):", *lines, *(f"SETTINGS DIFFER, first | second: {d}" for d in bad), *(f"SETTINGS: both sides run with {k[8:]}" for k in on),
             "settings: the same on both sides" if not bad and not on else "NOT STARTED: settings"], not bad and not on)


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[3] not in ("ios", *APP):
        sys.exit(__doc__)
    text, ok = check(*sys.argv[1:])
    print("\n".join(text))
    sys.exit(not ok)
