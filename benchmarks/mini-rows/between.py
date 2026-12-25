"""between.py <gate.py> <its arguments...> : runs the kit's gate.py unchanged and looks at the machine only between two pairs.

Rule of the audit, 25 Dec 2026: from the start of a timed row to its end nothing else of ours runs. So this process itself reads
the load, the free space and cleaned.py's one time, before each pair, after the last one and never during one. The one program it starts there is
b015's `beside.mjs look`: which processes of ours are new, and which lane woke. Each gives marks for judged.py; without that look no row starts.
Below the limit of the disk it ends the row.
The load that gate.py writes beside each start is the one read before the pair. No clock runs beside the row: when it takes longer
than expected, the quiet file gets its new end here, between two pairs."""
import importlib.util, json, os, re, shutil, subprocess, sys, time
from twice import is_alarm, marks_of

LIMIT, DISK, INSIDE = float(os.environ.get("DISK_LIMIT_GB", "110")), "/Volumes/SSD_2TB", "/System/Volumes/Data"
QUIET, NAME = os.environ.get("QUIET", os.path.expanduser("~/.merge-keeper/quiet")), os.environ.get("ROW_NAME", "a timed row")
sys.path.insert(0, "/Volumes/SSD_2TB/.tmp/own/benchmarks/host-check")
import cleaned  # the one look at the owner's cleaning job that is allowed: the change time of its log
JOB = cleaned.log_path(); wrote = [cleaned.changed(JOB)]
HERE = os.path.dirname(os.path.abspath(__file__))
LOOK = json.loads(os.environ.get("LOOK", "null")) or ["node", f"{HERE}/beside/beside.mjs", "look"]
LANES = os.environ.get("LANES", os.path.expanduser("~/.bench-host/lanes.txt"))
real, seen, t0 = os.getloadavg, [(0.0, 0.0, 0.0)], time.time()
os.getloadavg = lambda: seen[0]


jobs, failed = [], []  # (pair, why) of the cleaning job; the looks that failed


def look(state):
    """One look of b015's script. What it says, or None when it failed."""
    try: r = subprocess.run([*LOOK, state, LANES], capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.TimeoutExpired): return None
    return r.stdout.strip() if r.returncode == 0 else None


def all_marks(state):
    """The marks of the looks (twice.py) and those of the cleaning job, which marks and never voids."""
    try: looks = json.load(open(state))["looks"]
    except (OSError, ValueError, KeyError): looks = []
    m = marks_of(looks); names = lambda found: ", ".join(o.get("process") or f"lane {o.get('lane')}" for o in found if is_alarm(o))
    why = [f"after pair {i}: {names(f)}" for i, f in enumerate(looks, 1) if names(f)]
    return {"pairs": sorted({*m["pairs"], *(p for p, _ in jobs)}), "load": m["load"], "unknown": m["unknown"] or bool(failed), "why": why + [w for _, w in jobs] + failed,
            "starts": [sum(1 for o in f if o.get("service")) for f in looks]}  # of the standing services after pair 1, 2, ...: counted, no marks


def between(done, of, log, end):
    """Before pair `done` (from 0), and once after the last. Returns the expected end."""
    base = re.sub(r"[-.]between\.log$", "", log); state = base + "-beside.json"
    seen[0] = real()
    ssd, inside, now = shutil.disk_usage(DISK).free / 2**30, shutil.disk_usage(INSIDE).free / 2**30, time.time()
    with open(log, "a") as f:
        f.write(f"{time.strftime('%H:%M:%S')} {f'before pair {done + 1} of {of}' if done < of else 'after the last pair'}: load {seen[0][0]:.1f}, free {ssd:.0f} GB, internal {inside:.0f} GB\n")
        wrote[0], mark = cleaned.beside(wrote[0], done, JOB)
        if not done and wrote[0] is None:
            mark = cleaned.UNKNOWN
        if mark and (done or wrote[0] is None):
            f.write(f"{time.strftime('%H:%M:%S')} {mark}\n")
        if done and mark and wrote[0] is not None:
            jobs.append((done, mark))
        said = look(state); f.write(f"{time.strftime('%H:%M:%S')} {said or 'the look for our own processes failed'}\n")
    if said is None:
        if not done: sys.exit("NOT STARTED: the look for our own processes does not work")
        failed.append(f"the look after pair {done} failed")
    with open(base + "-marks.json", "w") as f:
        json.dump(all_marks(state), f)
    if done == of: return end
    if ssd < LIMIT:
        sys.exit(f"STOP before pair {done + 1} of {of}: {ssd:.0f} GB free, the limit is {LIMIT:.0f}. The row does not count.")
    if done and now > end:
        end = now + (now - t0) / done * (of - done)
        if os.path.exists(QUIET):
            with open(QUIET, "w") as f:
                f.write(f"#738 {NAME}, longer than estimated, new expected end {time.strftime('%H:%M', time.localtime(end))}\n")
    return end


if __name__ == "__main__":
    path, args = os.path.abspath(sys.argv[1]), sys.argv[2:]
    sys.path.insert(0, os.path.dirname(path))
    spec = importlib.util.spec_from_file_location("gate", path); gate = importlib.util.module_from_spec(spec); sys.modules["gate"] = gate; spec.loader.exec_module(gate)
    command, starts, end = gate.command, [0], [t0 + 60 * float(os.environ.get("ROW_MINUTES", "0") or 0)]
    results, pairs = args[4], int(args[5]); log = f"{results.rstrip('/')}-{args[1]}-between.log"

    def watched(kind, out):
        if starts[0] % 2 == 0:
            end[0] = between(starts[0] // 2, pairs, log, end[0])
        starts[0] += 1
        return command(kind, out)

    gate.command = watched
    r = gate.main(*args)
    between(pairs, pairs, log, end[0])  # the look after the last pair
    sys.exit(r)
