"""Measures what #736 adds to a commit that changes one text: the bar step after the commit and the sheet sync inside it, on both sides.
page.py try <variants>, bench <variant>, more <variant>. It prints no time: judge.py does. Every run is kept."""
import json, os, subprocess, sys, time
sys.path.insert(0, "/Volumes/SSD_2TB/.tmp/736-rerun"); sys.dont_write_bytecode = True; import watch
K = "/Volumes/SSD_2TB/.tmp/pr-736/page"; SHA = os.environ["HEADSHA"]; PAIRS, CONTROL, FRAMES = 20, 20, 600
E = os.path.expanduser(f"~/bn-evidence/pr-736/{SHA[:9]}-2/page"); os.makedirs(E, exist_ok=True); ME = sys.argv[1]
TOP = {"A": (2, "BakePageController", ""), "B": (2, "BakePageController", ""), "C": (2, "BakePageController", "BakeSheetViewController"), "D": (1, "RootViewController", "")}
def sim(*a): return subprocess.run(["xcrun", "simctl", *a], capture_output=True, text=True)
def one(side, case, frames=FRAMES, shots=None):
    app = f"com.bakenative.pagebench.{side}"; sid = os.environ["UDID"]; load = os.getloadavg()[0]
    p = subprocess.Popen(["xcrun", "simctl", "launch", "--console", "--terminate-running-process", sid, app, "-Case", case, "-Frames", str(frames)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    line, other, t0 = None, [], time.time(); os.set_blocking(p.stdout.fileno(), False); buf = b""; end = False
    while time.time() - t0 < 45 and line is None and not end:
        try: new = os.read(p.stdout.fileno(), 1 << 20); buf += new; end = not new
        except BlockingIOError: pass
        while b"\n" in buf:
            l, buf = buf.split(b"\n", 1); l = l.decode("utf-8", "replace").rstrip("\r")
            if l.startswith("PAGE_BENCH "): line = json.loads(l[11:])
            else: other.append(l[:300])
        time.sleep(0.05)
    if shots and line: sim("io", sid, "screenshot", f"{E}/{shots}.png")
    sim("terminate", sid, app); p.kill(); p.wait(); line = line or {}
    n = [len(line.get(k, [])) for k in ("commit", "chrome", "sheet")]
    ok = (line.get("depth"), line.get("top"), line.get("over")) == TOP[case] and n == [frames] * 3 and line["commits"] >= frames and (line["looks"] == 0) == (side == "h") and line["barHidden"] is False and line["env"] == {}
    return {"side": side, "case": case, "ok": ok, "t": t0, "load": load, **({} if ok else {"out": other[-20:]}), **line}
def boot(): return subprocess.run(["bash", "/Volumes/SSD_2TB/.tmp/gate/bootid.sh", os.environ["UDID"]], capture_output=True, text=True).stdout.strip()
TIMES = ("commit", "chrome", "sheet", "cpuNs") # never printed here: only judge.py shows a number, after the verdict was made twice
plain = lambda r: json.dumps({k: v for k, v in r.items() if k not in TIMES})
def run(case, tag):
    if os.path.exists(f"{E}/raw-{tag}.jsonl"): sys.exit(f"raw-{tag}.jsonl exists, not written over")
    w = watch.Watch(E, tag, PAIRS + CONTROL); raw = open(f"{E}/raw-{tag}.jsonl", "x"); first = boot(); raw.write(json.dumps({"set": "boot", "id": first}) + "\n"); bad = 0
    print(f"{case}, head {SHA}: {PAIRS} pairs base/head, {CONTROL} base/base, in turns, {FRAMES} frames, start {time.strftime('%T')}, load {os.getloadavg()[0]:.1f}", flush=True)
    for i in range(PAIRS):
        for name, o in (("base/head", "h"), ("base/base", "b2")):
            got = [one(s, case) for s in (("b", o) if i % 2 == 0 else (o, "b"))]
            raw.write(json.dumps({"set": name, "n": w.after(name, got), "runs": got}) + "\n"); raw.flush()
            for g in got:
                if not g["ok"]: bad += 1; print("BAD RUN", plain(g), flush=True)
    last = boot(); raw.write(json.dumps(w.end()) + "\n"); raw.write(json.dumps({"set": "boot", "id": last}) + "\n"); raw.close()
    print(f"end {time.strftime('%T')}, {bad} bad runs, one boot: {first == last != ''}", flush=True); return bad == 0 and first == last != ""
if __name__ == "__main__":
    if ME == "try":
        for s in ("b", "b2", "h"):
            r = sim("install", os.environ["UDID"], f"{K}/out/{s}.app")
            if r.returncode: sys.exit(f"install {s} FAILED {r.stderr}")
        for what in ("settings", "profile"): # both sides built the same way
            x, y = (open(f"{K}/out/{s}.{what}").read().splitlines() for s in ("b", "h"))
            if x != y: sys.exit(f"STOP: the {what} of the two sides differ: {sorted(set(x) ^ set(y))[:12]}")
        for s in ("b", "b2", "h"): # and started the same way, clean
            r = one(s, sys.argv[2][0], 60)
            if r.get("env") != {}: sys.exit(f"STOP: {s} does not run clean: {r.get('env')} {r.get('out', '')}")
        print("settings: both sides built with the same settings, all three apps run without a Malloc or debug setting")
        ok = True
        for case in sys.argv[2]:
            for s in ("b", "h"):
                r = one(s, case, 120, f"try-{case}-{s}"); ok &= r["ok"]
                print("try", plain(r), flush=True)
        sys.exit(0 if ok else 1)
    sys.exit(0 if run(sys.argv[2], sys.argv[2] + ("-more" if ME == "more" else "")) else 1)
