"""pairs985.py plant <diag log> | control <control.json> | layers <jsonl...>   The checks between the parts of rows985.sh. Judged rows: `... instr`."""
import json, os, re, sys
sys.path.insert(0, "/Volumes/SSD_2TB/.tmp/gate/kit-985"); import gate
what, *a = sys.argv[1:]
if what == "plant":  # <log> <raw file> <rounds>: every run by itself, 480 steps of the scroll, each with its planted time (plantMs at least 480 times the plant, at most 10 % more)
    t = open(a[0]).read(); raw = [json.loads(l) for l in open(a[1])]; n = int(a[2]); bad = []
    for r in raw:
        s, m = re.search(r"GATE_SCROLL .*?\bsteps=(\d+)", r["text"]), re.search(r"GATE_WORK .*?plantMs=([\d.]+)", r["text"]); want = 480 * r["ms"]
        if r["exit"] or not s or not m or s[1] != "480" or not want <= float(m[1]) <= want * 1.1: bad.append((r["round"], r["ms"], r["exit"], s and s[1], m and m[1]))
    ran = not bad and [sum(r["ms"] == ms for r in raw) for ms in (0, 1, 2)] == [n] * 3
    seen = re.findall(r"(\d) ms, instr: planted .*?, (-?\d+) % of it", t); ok = ran and [s[0] for s in seen] == ["1", "2"] and all(90 <= int(s[1]) <= 110 for s in seen)
    print("the plant ran as often as expected (480 steps in each run):", "yes" if ran else f"NO, {len(raw)} runs, bad (round, ms, exit, steps, plantMs): {bad}", "| seen in instructions:", ", ".join(f"{s[0]} ms {s[1]} %" for s in seen) or "nothing", "|", "ok" if ok else "FAILED"); sys.exit(not ok)
if what == "control":
    d = json.load(open(a[0])); rows = {k: v for k, v in d["rows"].items() if k.endswith("instr")}; assert len(rows) == 2, list(d["rows"]); more, bad = d["pairs"], []
    for k, v in rows.items():
        half = (v["high"] - v["low"]) / 2; good = half <= 1.5 and max(-v["low"], v["high"]) <= 3; print(f"{k}: half range {half:.2f} points, limit 1.5: {'good' if good else 'NOT GOOD'}")
        if not good: bad.append(k); more = max(more, gate.needed(d["pairs"], v))
    print(f"instructions ask for {more} pairs"); sys.exit(0 if not bad else 1)
got = {}
for path in a:
    for l in open(path):
        r = json.loads(l)
        for page, at, rest in re.findall(r"(?m)^(\S+) GATE_LAYERS .*?at=(\w+) (.*)$", r["output"]): got.setdefault((os.path.basename(path).split(".")[0], r["side"], page, at, rest.strip()), []).append(r["pair"])
for k, v in sorted(got.items()): print("GATE_LAYERS", *k, f"({len(v)} runs)")
if not got: print("NO GATE_LAYERS LINE"); sys.exit(1)
