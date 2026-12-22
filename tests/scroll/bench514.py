"""#514 kit, B against C only, for builds that already exist: libs, check, run, ink, alloc, report.

Build each variant in its own checkout with that checkout's own copy of this script. The timed
builds (check, run, ink) and the allocation builds (alloc) need separate output folders. Sides: b, c.
"""
import hashlib
import json
import os
from pathlib import Path
import re
from statistics import median
import subprocess
import sys
import time
import uuid
import zipfile

ORDERS = ("bc", "cb") * 12
SCRIPTS = ("latin", "korean", "hebrew")
# Every label has ink outside its box. Only C draws it, so this row stands on its own (iOS only).
INK = "ink"
COLUMNS = ["mount"]
for action in ("edit", "idle", "scroll"):
    COLUMNS.extend([action, action + "_p95", action + "_art", action + "_live"])
COLUMNS.extend(["live_per_slot", "measured", "prepared", "after_measure", "different"])
TESTS = ["testLatinFirst", "testKoreanFirst", "testHebrewFirst"]
ROOT = Path(__file__).resolve().parents[2]


class Failed514(RuntimeError):
    """The app ran and reported a failed check."""


def app(side, alloc=False):
    return "com.bakenative.demo." + ("alloc514" if alloc else "p514") + side


def rust_library(platform, side, out):
    """SHA-256 of the Rust library inside the build that is measured, not of a checkout's copy."""
    if platform == "android":
        with zipfile.ZipFile(out / (side + ".apk")) as apk:
            names = [n for n in apk.namelist() if re.fullmatch(r"lib/[^/]+/libbakenative\.so", n)]
            if len(names) != 1:
                raise RuntimeError(f"{side}: expected one libbakenative.so, found {names}")
            data = apk.read(names[0])
    else:
        found = list((out / side / "Build/Products").glob("*/libbake_abi.a"))
        if len(found) != 1:
            raise RuntimeError(f"{side}: expected one libbake_abi.a, found {[str(p) for p in found]}")
        data = found[0].read_bytes()
    return hashlib.sha256(data).hexdigest()


def rust_libraries(platform, out):
    """Every variant changes Rust, so two equal libraries mean that one build is wrong."""
    hashes = {side: rust_library(platform, side, out) for side in SIDES}
    for side, value in hashes.items():
        print("rust", side, value, flush=True)
    for value in set(hashes.values()):
        same = [side for side in SIDES if hashes[side] == value]
        if len(same) > 1:
            raise RuntimeError(f"variants {', '.join(same)} contain the same Rust library {value}")
    return hashes


def device(*args):
    return subprocess.check_output(["agent-device", *args, "--session", os.environ["S"]],
                                   text=True, timeout=180)


def android_sample(side, rotation, validate, alloc=False):
    token = uuid.uuid4().hex
    args = ["--es", "rotation", str(rotation), "--es", "run", token,
            "--ez", "validate", str(validate).lower(), "--ez", "alloc", str(alloc).lower()]
    device("open", app(side, alloc), "--activity", app(side, alloc) + "/com.bakenative.List514Activity",
           *["--launch-args=" + arg for arg in args], "--relaunch", "--no-snapshot")
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        time.sleep(2)
        snapshot = " ".join(device("snapshot").split())
        if "FAILED514" in snapshot:
            raise Failed514(snapshot)
        match = re.search(("ALLOC514 " if alloc else "LIST514 ") + token + r" (.*?) END514", snapshot)
        if match:
            return match[1] if alloc else parse(match[1], validate)
    raise TimeoutError(token)


def ios_test(side, name, out):
    xctest, = (out / side / "Build/Products").glob("*.xctestrun")
    done = subprocess.run(
        ["xcodebuild", "test-without-building", "-xctestrun", str(xctest),
         "-parallel-testing-enabled", "NO", "-destination", os.environ["DESTINATION"],
         "-only-testing:BakeNativeKitTests/List514Tests/" + name],
        text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=300)
    # A run without tests ends as a success, so the exit code alone proves nothing.
    if not re.search(r"Executed 1 test, with \d+ failures?", done.stdout):
        raise RuntimeError(f"{side} {name}: not exactly one test ran\n{done.stdout[-3000:]}")
    return done


def ios_sample(side, rotation, validate, out, alloc=False, ink=False):
    name = "testInkRow" if ink else "testAllocationPass" if alloc else "testValidation" if validate else TESTS[rotation]
    done = ios_test(side, name, out)
    found = re.search(("ALLOC514" if alloc else "LIST514") + r" ios (.*?) END514", done.stdout)
    if done.returncode or not found:
        raise RuntimeError(done.stdout[-3000:])
    return found[1] if alloc else parse(found[1], validate, (INK,) if ink else SCRIPTS)


def ios_lost_words(side, out):
    """Number of x positions without the last word. Any other failure is an error."""
    source = (ROOT / "native/uikit-tests/List514Tests.swift").read_text(encoding="utf-8").splitlines()
    word, = [i for i, line in enumerate(source, 1) if "XCTAssertTrue(try hasFinalWord(" in line]
    done = ios_test(side, "testBothSnapDirections", out)
    lines = [int(n) for n in re.findall(r"List514Tests\.swift:(\d+): error:", done.stdout)]
    count = int(re.search(r"Executed 1 test, with (\d+) failure", done.stdout)[1])
    if any(n != word for n in lines) or (count > 0) != bool(lines) or (count > 0) != bool(done.returncode):
        raise RuntimeError(f"{side}: another failure than the lost word\n{done.stdout[-3000:]}")
    return count


def android_lost_word(message):
    """The app stops at the first failure: a third line in a too narrow box, or no last word."""
    if "missing last word" in message:
        return True
    lines = re.search(r"unexpected lines at \d+, width=([\d.]+) vs (\d+)", message)
    return bool(lines) and float(lines[1]) > int(lines[2])


SIDES = {"b": "B", "c": "C"}
TIMED = {"b": "7f262fc128dcdf5b80bcf6f006fa248c5f986e4e",
         "c": "9a0243bb7166add52c3e18b98904418a1594cfac"}
ALLOC = {"b": "5441c584bd6b47088dedbb463f380e226ca32610",
         "c": "fef9411e5354613c23290331981294827afe33d7"}
# C without the larger surface for ink outside the box. It has the same Rust source as C, so its
# library is not compared. Only iOS changed.
BEFORE_INK = {"p": "c9e2dc252f2075cd843677688ce47bab2b319ebc"}


def commits(out, expected):
    """Refuse builds of another commit, such as an earlier C."""
    found = {side: (out / (side + ".sha")).read_text().strip() for side in expected}
    if found != expected:
        raise RuntimeError(f"wrong builds: {found}, expected {expected}")
    return found


ALLOC_COLUMNS = ("steps", "edits", "measures", "art_bytes", "art_objects",
                 "managed_live", "native_live", "live_blocks", "hook_status",
                 "rust_bytes", "rust_calls", "libc_bytes", "libc_calls")


def allocation_pass(platform, out):
    rust = rust_libraries(platform, out)
    variants, builds = dict(SIDES), dict(ALLOC)
    if platform == "ios":
        variants, builds = dict(SIDES, p="C before ink"), dict(ALLOC, **BEFORE_INK)
        rust["p"] = rust_library(platform, "p", out)
    shas = commits(out, builds)
    means = {}
    with (out / "alloc.jsonl").open("x") as log:
        for side, variant in variants.items():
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
                means[side, name] = mean
                result = dict(platform=platform, variant=variant, sha=shas[side], case=name,
                              rust=rust[side],
                              totals=totals, rust_self_test="16405 B / 3 calls",
                              libc_hook={0: "not measured: unavailable or busy",
                                         1: "19375 B / 4 calls; includes Rust",
                                         2: "not measured: self-test mismatch"}[hook],
                              **{"per_" + unit: mean})
                print(json.dumps(result), file=log, flush=True)
                print(json.dumps(result), flush=True)
            assert seen == {"control", "idle", "short", "five", "row"}
        # What the ink fix adds for an ordinary label: nothing is expected.
        for name in ("control", "idle", "short", "five", "row") if platform == "ios" else ():
            before, after = means["p", name], means["c", name]
            added = {key: round(after[key] - before[key], 2) for key in after
                     if after[key] is not None and before[key] is not None}
            print(json.dumps({"ink_adds": name, **added}), file=log, flush=True)
            print(json.dumps({"ink_adds": name, **added}), flush=True)


def parse(line, validate=False, scripts=SCRIPTS):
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
        data[(*SCRIPTS, INK)[int(script)]] = row
    assert set(data) == set(scripts), data.keys()
    return data


def report(blocks, scripts=SCRIPTS):
    assert len(blocks) == 48
    for script in scripts:
        for metric in COLUMNS:
            def series(start, side):
                return [row[side][script][metric] for row in blocks[start:start+24]]
            x, y, baseline = series(0, "b"), series(0, "control"), series(24, "b")
            for side in ("c",):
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
    commits(out, TIMED)
    save({"rust": rust_libraries(platform, out)})
    wrong = []
    for side in SIDES:
        print("validation", side, flush=True)
        if platform == "android":
            device("install", str(out / (side + ".apk")))
            # One launch checks the 16 positions first, then the list.
            try:
                data, lost = android_sample(side, 0, True), 0
            except Failed514 as error:
                if not android_lost_word(str(error)):
                    raise
                data, lost = None, "1 or more"
        else:
            data = ios_sample(side, 0, True, out)
            lost = ios_lost_words(side, out)
        save({"validation": side, "data": data, "lost_words": lost})
        # B is the code with the known fault. If it passes, the check has lost its teeth.
        if side == "b" and not lost:
            wrong.append("b does not show the known lost word")
        if side != "b" and lost:
            wrong.append(f"{side} lost the last word at {lost} of 16 positions")
    if wrong:
        raise RuntimeError("; ".join(wrong))


def measure(platform, out, ink=False):
    assert not ink or platform == "ios"
    shas = commits(out, TIMED)
    def trial(side, index):
        print(index, side, flush=True)
        if platform == "android":
            return android_sample(side, index % 3, False)
        return ios_sample(side, index % 3, False, out, ink=ink)
    with (out / ("ink.jsonl" if ink else "raw.jsonl")).open("x") as log:
        def save(row):
            print(json.dumps(row), file=log, flush=True)
        save({"shas": shas, "platform": platform})
        if ink:
            save({"rust": rust_libraries(platform, out)})
        else:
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
        report(blocks, (INK,) if ink else SCRIPTS)


if __name__ == "__main__":
    command, target, path, *args = sys.argv[1:]
    assert target in ("android", "ios")
    out = Path(path).resolve()
    if command == "libs":
        rust_libraries(target, out)
    elif command == "check":
        check(target, out, lambda row: print(json.dumps(row), flush=True))
    elif command == "alloc":
        allocation_pass(target, out)
    elif command == "run":
        measure(target, out)
    elif command == "ink":
        measure(target, out, ink=True)
    elif command == "report":
        rows = [json.loads(line) for line in (out / "raw.jsonl").read_text().splitlines()]
        report([row for row in rows if "b" in row])
    else:
        raise ValueError(command)
