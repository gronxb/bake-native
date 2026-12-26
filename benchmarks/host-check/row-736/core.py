"""40 pairs base/base, then 40 pairs base/head; the order inside a pair alternates. Only measures: judge.py makes the numbers later."""
import json, os, subprocess, sys, time
sys.path.insert(0, "/Volumes/SSD_2TB/.tmp/736-rerun"); sys.dont_write_bytecode = True; import watch
T = "/Volumes/SSD_2TB/.tmp/pr-736"; E = os.path.expanduser(f"~/bn-evidence/pr-736/{os.environ['HEADSHA'][:9]}-2/rust"); PAIRS = 40
os.makedirs(E, exist_ok=True)
def one(side):
    t0 = time.time(); r = subprocess.run([f"{T}/bin/{side}"], capture_output=True, text=True)
    rows = {int(l.split()[0]): l.split()[2:] for l in r.stdout.splitlines()}
    return {"side": side, "ok": r.returncode == 0 and len(rows) == 5, "t": t0, "load": os.getloadavg()[0], "rows": rows}
if os.path.exists(f"{E}/raw-core.jsonl"): sys.exit(f"raw-core.jsonl exists, not written over")
w = watch.Watch(E, "core", 2 * PAIRS); raw = open(f"{E}/raw-core.jsonl", "x"); bad = 0
print(f"core rows: {PAIRS} pairs base/base, {PAIRS} base/head, start {time.strftime('%T')}, load {os.getloadavg()[0]:.1f}", flush=True)
for name, other in (("base/base", "b2"), ("base/head", "h")):
    for i in range(PAIRS):
        got = [one(s) for s in (("b", other) if i % 2 == 0 else (other, "b"))]; bad += not all(g["ok"] for g in got)
        raw.write(json.dumps({"set": name, "n": w.after(name, got), "runs": got}) + "\n"); raw.flush()
raw.write(json.dumps(w.end()) + "\n"); raw.close(); print(f"end {time.strftime('%T')}, {bad} bad pairs"); sys.exit(1 if bad else 0)
