"""The watcher alone, before the row: 30 looks in 14 minutes with nothing measured between them. How many would be marked?
Exit 0: at most 10 %. 4: more, to Audit before the row. 3: load of ours or a failed look. It prints no name of a program; the state file on the machine has the names and the parents."""
import os, sys, time
sys.path.insert(0, "/Volumes/SSD_2TB/.tmp/736-rerun"); sys.dont_write_bytecode = True; import watch
E = os.path.expanduser(f"~/bn-evidence/pr-736/{os.environ['HEADSHA'][:9]}-2/alone"); LOOKS, EACH, MOST = 30, 28, 0.10
if os.path.exists(f"{E}/beside-alone.json"): sys.exit("beside-alone.json exists, not written over")
os.makedirs(E); w = watch.Watch(E, "alone", LOOKS); print(f"the watcher alone: {LOOKS} looks, one each {EACH} s, start {time.strftime('%T')}", flush=True)
for i in range(LOOKS):
    one = {"side": "none", "t": time.time(), "load": os.getloadavg()[0]}; time.sleep(EACH); w.after("alone", [one, one])
m = w.end(); share = len(m["pairs"]) / LOOKS; print(f"end {time.strftime('%T')}: {len(m['pairs'])} of {LOOKS} marked, {100 * share:.0f} %, limit {100 * MOST:.0f} %", flush=True)
sys.exit(3 if m["load"] or m["unknown"] else 4 if share > MOST else 0)
