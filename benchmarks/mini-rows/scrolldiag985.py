"""scrolldiag985.py <out> <raw file> <rounds> : scripted scroll of one build, both list pages, with 0, 1 and 2 ms planted per step, in turns. Judges nothing."""
import json, os, re, statistics as st, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import between
K = "/Volumes/SSD_2TB/.tmp/gate/kit-985/gate.py"; PAGES = ("react-coinlist20hz", "react-coinlist20hz-clip")
nums = lambda t: {k: float(x) for k, x in re.findall(r"(\w+)=([\d.]+)", t)}


def read(text):
    """{page: numbers} of one launch of both pages; a page without both of its lines is left out."""
    got = {}
    for p in PAGES:
        s, w = (re.search(rf"(?m)^{p} (?:.*?{m} )(.*)$", text) for m in ("GATE_SCROLL", "GATE_WORK"))
        if s and w: got[p] = nums(w[1]) | nums(s[1])
    return got


def main(out, raw, rounds):
    raw = open(raw, "x"); got = {(p, ms): [] for p in PAGES for ms in (0, 1, 2)}; end = between.t0 + 60 * float(os.environ.get("ROW_MINUTES", "0") or 0)
    for i in range(rounds):
        end = between.between(i, rounds, raw.name + ".between.log", end)  # nothing looks at the machine during a round
        for ms in ([0, 1, 2], [2, 0, 1], [1, 2, 0], [2, 1, 0], [0, 2, 1], [1, 0, 2])[i % 6]:
            r = subprocess.run([sys.executable, K, "launch", "scroll", out], capture_output=True, text=True, env=os.environ | {"GATE_EXTRA_MS": str(ms)}); text = r.stdout + r.stderr; v = read(text)
            raw.write(json.dumps({"round": i, "ms": ms, "exit": r.returncode, "load": os.getloadavg()[0], "pages": v, "text": text[-6000:]}) + "\n"); raw.flush()
            if len(v) < 2: print(f"round {i}, {ms} ms: only {list(v)}, exit {r.returncode}: {text[-300:]}")
            for p in v: got[p, ms].append(v[p])
    between.between(rounds, rounds, raw.name + ".between.log", end)  # the look after the last round
    marks = json.load(open(raw.name + "-marks.json"))
    if marks["load"] or marks["unknown"]: sys.exit(f"the proof does not count, no number: {'; '.join(marks['why'])}")
    print(f"marked rounds: {marks['pairs'] or 'none'} {'; '.join(marks['why'])}")
    for p in PAGES:
        med = lambda ms, k: st.median(v[k] for v in got[p, ms])
        for ms in (0, 1, 2):
            x = [v["instr"] for v in got[p, ms]]
            print(f"{p}, {ms} ms: {len(x)} runs, thread {med(ms,'cpuMs'):.1f} ms, {med(ms,'instr')/1e6:.1f} M instr (spread {100*(max(x)-min(x))/st.median(x):.2f} %), slow cores {100*st.median(v['slowInstr']/v['instr'] for v in got[p, ms]):.0f} % of instr, commits {med(ms,'commits'):.0f}, host calls {med(ms,'hostCalls'):.0f}")
        for ms in (1, 2):
            for k, q in (("cpuMs", "plantMs"), ("instr", "plantInstr")): print(f"{p}, {ms} ms, {k}: planted {med(ms, q):.6g}, seen {med(ms, k) - med(0, k):.6g}")


if __name__ == "__main__": main(sys.argv[1], sys.argv[2], int(sys.argv[3]))
