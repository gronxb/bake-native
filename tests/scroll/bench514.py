"""#514 allocation-only builds. Never use these for timing. Build in each of the four checkouts (b=B, o=A, a=A2, c=C); run once per leased target."""
import json
import os
from pathlib import Path
import re
from statistics import median
import subprocess
import sys
import time
import uuid

ORDERS = ("bac", "bca", "abc", "acb", "cba", "cab") * 4
SCRIPTS = ("latin", "korean", "hebrew")
COLUMNS = ["mount"]
for action in ("edit", "idle", "scroll"):
    COLUMNS.extend([action, action + "_p95", action + "_art", action + "_live"])
COLUMNS.extend(["live_per_slot", "measured", "prepared", "after_measure", "different"])
TESTS = ["testLatinFirst", "testKoreanFirst", "testHebrewFirst"]
ROOT = Path(__file__).resolve().parents[2]


def run(*args, **kwargs):
    subprocess.run(args, check=True, **kwargs)


def app(side):
    return "com.bakenative.demo.alloc514" + side


def build(platform, side, out):
    assert side in SIDES
    out.mkdir(parents=True, exist_ok=True)
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if os.name == "nt":
        raise RuntimeError("Build on the assigned Macs only")
    if platform == "android":
        abi = os.environ.get("BAKE_ANDROID_ABIS", "arm64-v8a")
        assert abi in ("arm64-v8a", "armeabi-v7a")
        android = ROOT / "native/android"
        run("sh", "bakenative/build-rust.sh", cwd=android)
        run("sh", "gradlew", ":bakenative-demo:assembleRelease", "-Pbench514.id=" + app(side),
            "-Pbakenative.abis=" + abi, cwd=android)
        apk, = (android / "bakenative-demo/build/outputs/apk/release").glob("*.apk")
        import zipfile
        with zipfile.ZipFile(apk) as archive:
            assert b"LIBC_HOOKS_ENABLE=1" in archive.read(f"lib/{abi}/wrap.sh")
        import shutil
        shutil.copyfile(apk, out / (side + ".apk"))
    else:
        run("sh", "tools/build-rust-apple.sh", cwd=ROOT, env={**os.environ, "BAKE_RUST_SLICES": "ios-sim"})
        run("xcodebuild", "build-for-testing", "-scheme", "BakeNativeKitTests",
            "-configuration", "Release", "ENABLE_TESTABILITY=YES", "-destination",
            os.environ["DESTINATION"], "-derivedDataPath", str(out / side), cwd=ROOT)
    (out / (side + ".sha")).write_text(head + "\n")


def device(*args):
    return subprocess.check_output(["agent-device", *args, "--session", os.environ["S"]],
                                   text=True, timeout=180)


def android_sample(side, rotation, validate, alloc=False):
    token = uuid.uuid4().hex
    args = ["--es", "rotation", str(rotation), "--es", "run", token,
            "--ez", "validate", str(validate).lower(), "--ez", "alloc", str(alloc).lower()]
    device("open", app(side), "--activity", app(side) + "/com.bakenative.List514Activity",
           *["--launch-args=" + arg for arg in args], "--relaunch", "--no-snapshot")
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        time.sleep(2)
        snapshot = " ".join(device("snapshot").split())
        if "FAILED514" in snapshot:
            raise RuntimeError(snapshot)
        match = re.search(("ALLOC514 " if alloc else "LIST514 ") + token + r" (.*?) END514", snapshot)
        if match:
            return match[1] if alloc else parse(match[1], validate)
    raise TimeoutError(token)


def ios_sample(side, rotation, validate, out, alloc=False):
    xctest, = (out / side / "Build/Products").glob("*.xctestrun")
    prefix = "-only-testing:BakeNativeKitTests/List514Tests/"
    args = ["xcodebuild", "test-without-building", "-xctestrun", str(xctest),
            "-parallel-testing-enabled", "NO", "-destination", os.environ["DESTINATION"],
            prefix + ("testAllocationPass" if alloc else "testValidation" if validate else TESTS[rotation])]
    if validate:
        args.append(prefix + "testBothSnapDirections")
    output = subprocess.check_output(args, text=True, cwd=ROOT, timeout=300)
    found = re.search(("ALLOC514" if alloc else "LIST514") + r" ios (.*?) END514", output)
    if not found:
        raise RuntimeError(output[-3000:])
    return found[1] if alloc else parse(found[1], validate)


SIDES = {"b": "B", "o": "A", "a": "A2", "c": "C"}
ALLOC_COLUMNS = ("steps", "edits", "measures", "art_bytes", "art_objects",
                 "managed_live", "native_live", "live_blocks", "hook_status",
                 "rust_bytes", "rust_calls", "libc_bytes", "libc_calls")


def allocation_pass(platform, out):
    shas = {s: (out / (s + ".sha")).read_text().strip() for s in SIDES}
    assert len(set(shas.values())) == 4
    with (out / "alloc.jsonl").open("x") as log:
        for side, variant in SIDES.items():
            if platform == "android":
                device("install", str(out / (side + ".apk")))
                line = android_sample(side, 0, False, alloc=True)
            else:
                line = ios_sample(side, 0, False, out, alloc=True)
            seen = set()
            for field in line.split():
                name, raw = field.split("=")
                assert name not in seen
                seen.add(name)
                values = [int(s) for s in raw.split(",")]
                assert len(values) == len(ALLOC_COLUMNS)
                totals = dict(zip(ALLOC_COLUMNS, values))
                edits = totals["edits"]
                assert totals["steps"] == 128
                if name in ("idle", "control"):
                    assert edits == 0 and totals["measures"] == 0
                elif name == "row":
                    assert edits > 0
                else:
                    assert edits == 128
                if platform == "ios":
                    totals.update(managed_live=None)
                else:
                    totals.update(live_blocks=None)
                for counter in ("art_bytes", "art_objects"):
                    if totals[counter] < 0:
                        totals[counter] = None
                hook = totals.pop("hook_status")
                assert hook in (0, 1, 2)
                assert totals["rust_bytes"] >= 0 and totals["rust_calls"] >= 0
                if hook != 1:
                    totals.update(libc_bytes=None, libc_calls=None)
                unit = "text" if edits else "step"
                mean = {key: value / (edits or 128) if value is not None else None
                        for key, value in totals.items() if key in ALLOC_COLUMNS[3:]}
                result = dict(platform=platform, variant=variant, sha=shas[side], case=name,
                              totals=totals, rust_self_test="16405 B / 3 calls",
                              libc_hook={0: "not measured: unavailable or busy",
                                         1: "19375 B / 4 calls; includes Rust",
                                         2: "not measured: self-test mismatch"}[hook],
                              **{"per_" + unit: mean})
                print(json.dumps(result), file=log, flush=True)
                print(json.dumps(result), flush=True)
            assert seen == {"control", "idle", "short", "five", "row"}


def parse(line, validate=False):
    columns = COLUMNS[-4:] if validate else COLUMNS
    data = {}
    for part in line.split():
        script, values = part.split("=")
        numbers = [int(s) for s in values.split(",")]
        assert len(numbers) == len(columns), (part, columns)
        row = dict(zip(columns, numbers))
        if not validate:
            assert all(row[k] > 0 for k in ("mount", "edit", "idle", "scroll"))
        assert row["different"] == 0, ("line ends differ", part)
        data[SCRIPTS[int(script)]] = row
    assert len(data) == 3
    return data


def report(blocks):
    assert len(blocks) == 48
    for script in SCRIPTS:
        for metric in COLUMNS:
            def series(start, side):
                return [row[side][script][metric] for row in blocks[start:start+24]]
            x, y, baseline = series(0, "b"), series(0, "control"), series(24, "b")
            for side in ("a", "c"):
                candidate = series(24, side)
                result = {"script": script, "metric": metric, "variant": side,
                          "base": median(baseline), "value": median(candidate)}
                def paired(left, right):
                    values = sorted(100 * (b / a - 1) for a, b in zip(left, right))
                    return [values[6], median(values), values[17]]
                if metric.endswith("_p95") or metric in COLUMNS[-4:]:
                    status = "context"
                elif metric.endswith("_live") or metric == "live_per_slot":
                    status = "net live estimate, not allocation rate"
                elif min(x + y + baseline + candidate) < 0:
                    status = "unresolved"
                elif max(x + y + baseline) == 0:
                    status = "pass" if max(candidate) == 0 else "miss"
                elif min(x + y + baseline) == 0:
                    status = "cannot answer"
                else:
                    noise = paired(x, y)
                    comparison = paired(baseline, candidate)
                    result.update(control=noise, paired=comparison)
                    status = ("cannot answer" if noise[2] - noise[0] > 3 else
                              "pass" if comparison[1] <= 3 else "miss")
                print(json.dumps(dict(result, status=status)))


def check(platform, out, save):
    # The exact preflight used by the full run, including all scripts and
    # the narrow control. Never create raw.jsonl or enter a paired block.
    for side in "oac":
        print("validation", side, flush=True)
        if platform == "android":
            device("install", str(out / (side + ".apk")))
            data = android_sample(side, 0, True)
        else:
            data = ios_sample(side, 0, True, out)
        save({"validation": side, "data": data})


def measure(platform, out):
    shas = {s: (out / (s + ".sha")).read_text().strip() for s in SIDES}
    assert len(set(shas.values())) == 4
    if platform == "android":
        device("install", str(out / "b.apk"))
    def trial(side, index):
        print(index, side, flush=True)
        if platform == "android":
            return android_sample(side, index % 3, False)
        return ios_sample(side, index % 3, False, out)
    with (out / "raw.jsonl").open("x") as log:
        def save(row):
            print(json.dumps(row), file=log, flush=True)
        save({"shas": shas, "platform": platform})
        check(platform, out, save)
        blocks = []
        for i in range(24):
            pair = {"b": trial("b", i), "control": trial("b", i)}
            save(pair)
            blocks.append(pair)
        for i, order in enumerate(ORDERS):
            triple = {side: trial(side, i) for side in order}
            save(triple)
            blocks.append(triple)
        report(blocks)


if __name__ == "__main__":
    command, target, path, *args = sys.argv[1:]
    assert target in ("android", "ios")
    out = Path(path).resolve()
    if command not in ("build", "alloc"):
        raise ValueError("Allocation-only branch: use the original SHAs for check and run")
    if command == "build":
        build(target, args[0], out)
    elif command == "check":
        check(target, out, lambda row: print(json.dumps(row), flush=True))
    elif command == "alloc":
        allocation_pass(target, out)
    elif command == "run":
        measure(target, out)
    elif command == "report":
        report([json.loads(line) for line in (out / "raw.jsonl").read_text().splitlines()][4:])
    else:
        raise ValueError(command)
