"""#514 experiments only. Build in each of the three checkouts; run once per leased target."""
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
    return "com.bakenative.demo.p514" + side


def build(platform, side, out):
    assert side in ("a", "b", "c")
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


def android_sample(side, rotation, validate):
    token = uuid.uuid4().hex
    args = ["--es", "rotation", str(rotation), "--es", "run", token,
            "--ez", "validate", str(validate).lower()]
    device("open", app(side), "--activity", app(side) + "/com.bakenative.List514Activity",
           *["--launch-args=" + arg for arg in args], "--relaunch", "--no-snapshot")
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        time.sleep(2)
        snapshot = " ".join(device("snapshot").split())
        if "FAILED514" in snapshot:
            raise RuntimeError(snapshot)
        match = re.search(r"LIST514 " + token + r" (.*?) END514", snapshot)
        if match:
            return parse(match[1])
    raise TimeoutError(token)


def ios_sample(side, rotation, validate, out):
    xctest, = (out / side / "Build/Products").glob("*.xctestrun")
    prefix = "-only-testing:BakeNativeKitTests/List514Tests/"
    args = ["xcodebuild", "test-without-building", "-xctestrun", str(xctest),
            "-parallel-testing-enabled", "NO", "-destination", os.environ["DESTINATION"],
            prefix + TESTS[rotation]]
    if validate:
        args.append(prefix + "testBothSnapDirections")
    output = subprocess.check_output(args, text=True, cwd=ROOT, timeout=300)
    found = re.search(r"LIST514 ios (.*?) END514", output)
    if not found:
        raise RuntimeError(output[-3000:])
    return parse(found[1])


def parse(line):
    data = {}
    for part in line.split():
        script, values = part.split("=")
        numbers = [int(s) for s in values.split(",")]
        assert len(numbers) == len(COLUMNS), (part, COLUMNS)
        row = dict(zip(COLUMNS, numbers))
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
    for side in "ac":
        print("validation", side, flush=True)
        if platform == "android":
            device("install", str(out / (side + ".apk")))
            data = android_sample(side, 0, True)
        else:
            data = ios_sample(side, 0, True, out)
        save({"validation": side, "data": data})


def measure(platform, out):
    shas = {s: (out / (s + ".sha")).read_text().strip() for s in "bac"}
    assert len(set(shas.values())) == 3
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
    if command == "build":
        build(target, args[0], out)
    elif command == "check":
        check(target, out, lambda row: print(json.dumps(row), flush=True))
    elif command == "run":
        measure(target, out)
    elif command == "report":
        report([json.loads(line) for line in (out / "raw.jsonl").read_text().splitlines()][3:])
    else:
        raise ValueError(command)
