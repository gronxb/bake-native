"""The verdict of #736's timed row, from the raw files. Nothing else prints a number of the row.
judge.py verdict <variants>    judge.py complete <window>: exit 0 when the window has all its pairs    judge.py open <variant>: exit 0 only for NOT DECIDED
Each variant is judged twice by the shared twice.py: with all pairs, and without the marked ones. A window that is closed by itself (load of ours, a
failed look, more than 15 % of its own pairs marked) closes each variant that needs it. A closed variant shows no number."""
import json, os, random, re, statistics as st, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
from twice import closed_by, judged_twice
E = os.path.expanduser(f"~/bn-evidence/pr-736/{os.environ['HEADSHA'][:9]}-2"); FRAMES = 600; NAMES = {1: "text", 2: "transform", 3: "moved", 4: "resized", 5: "background"}
WHAT = {"A": "a pushed page in front", "C": "as A, under an open `bake-modal` sheet; a stand-in, because <Modal> never opens a UIKit sheet", "D": "the root's own page in front, under the host's visible bar"}
SIZE = lambda tag: 40 if tag == "core" else 20 # pairs of each set in a window
path = lambda tag: f"{E}/{'rust' if tag == 'core' else 'page'}/raw-{tag}.jsonl"
us = lambda v: st.median(v) / 1000
bar = lambda r: us([a + b for a, b in zip(r["chrome"], r["sheet"])])
whole = lambda r: us([a + b for a, b in zip(r["commit"], r["chrome"])])
control_ok = lambda lo, hi: -3 <= lo and hi <= 3 and hi - lo <= 3
def ci(v): r = random.Random(736); m = sorted(st.median(r.choices(v, k=len(v))) for _ in range(10000)); return st.median(v), m[250], m[9749]
class Window:
    def __init__(self, tag):
        self.tag = tag; lines = [json.loads(l) for l in open(path(tag))] if os.path.exists(path(tag)) else []
        self.rows = [l for l in lines if "runs" in l]; self.marks = next((l for l in lines if l["set"] == "marks"), None); self.boots = [l["id"] for l in lines if l["set"] == "boot"]
    def pairs(self, name, keep=lambda n: True): return [{g["side"]: g for g in r["runs"]} for r in self.rows if r["set"] == name and all(g["ok"] for g in r["runs"]) and keep(r["n"])]
    def fault(self): # why the window gives no numbers, whatever they are
        if len(self.boots) == 2 and (self.boots[0] != self.boots[1] or not self.boots[0]): return "NOT VALID: more than one boot"
        if not self.marks or [len(self.pairs(s)) for s in ("base/base", "base/head")] != [SIZE(self.tag)] * 2 or (self.tag != "core" and len(self.boots) != 2): return "NOT COMPLETE"
        closed = closed_by(self.marks, len(self.rows)); return closed and f"{closed} (window {self.tag})"
def core(w, keep):
    out, text = [], {}
    for name, o in (("base/base", "b2"), ("base/head", "h")):
        ps = [{s: g["rows"] for s, g in p.items()} for p in w.pairs(name, keep)]; f = lambda side, r, k: [float(p[side][r][k]) for p in ps]; out.append(f"== core {name}: {len(ps)} pairs")
        for r, what in NAMES.items():
            r = str(r); res = []
            for k, q in ((0, "p50"), (1, "p95")):
                d, lo, hi = ci([100 * (y / x - 1) for x, y in zip(f("b", r, k), f(o, r, k))]); res.append(f"{q} {st.median(f('b', r, k)):.1f} -> {st.median(f(o, r, k)):.1f} us, {d:+.2f} % [{lo:+.2f}, {hi:+.2f}]")
                if r == "1" and k == 0: text[o] = (lo, hi)
            al = {s: sorted({(p[s][r][2], p[s][r][3]) for p in ps}) for s in ("b", o)}
            out.append(f"   row {r} {what}: " + "; ".join(res) + f"; allocations b {al['b']} {o} {al[o]}; number rose {sorted({p[o][r][4] for p in ps})}; host calls {sorted({(p['b'][r][5], p[o][r][5]) for p in ps})}")
    return text, out
def variant(case, tags, windows, keep): # keep(tag) gives the filter of that window
    text, _ = core(windows["core"], keep("core")); out, res = [], {}; valid = control_ok(*text["b2"]); base_of = lambda ps: st.median(whole(p["b"]) for p in ps)
    for name, o in (("base/base", "b2"), ("base/head", "h")):
        ps = [p for t in tags for p in windows[t].pairs(name, keep(t))]; base = base_of(ps); d, lo, hi = ci([bar(p[o]) - bar(p["b"]) for p in ps]); q = 100 / base; res[o] = (lo * q, hi * q, hi, base)
        out += [f"== {case} {name}: {len(ps)} pairs", f"   bar step + sheet sync {st.median(bar(p['b']) for p in ps):.1f} -> {st.median(bar(p[o]) for p in ps):.1f} us, added {d:+.2f} us [{lo:+.2f}, {hi:+.2f}] = {d*q:+.2f} % [{lo*q:+.2f}, {hi*q:+.2f}]",
            f"   whole commit, base {base:.1f} us -> calculated {base + d:.1f} us (measured, only for information: {st.median(whole(p[o]) for p in ps):.1f} us)"]
        out += [f"   {s}: steps {sorted({p[s]['steps'] for p in ps})} for {FRAMES} commits, bars worked out {sorted({p[s]['looks'] for p in ps})} times, page color {sorted({tuple(p[s]['pageColor']) for p in ps})}, main thread {st.median(p[s]['cpuNs'] for p in ps)/1000/FRAMES:.0f} us a frame" for s in ("b", o)]
    for t in tags: # every window has its own control
        ps = windows[t].pairs("base/base", keep(t)); _, lo, hi = ci([bar(p["b2"]) - bar(p["b"]) for p in ps]); valid &= control_ok(lo * 100 / base_of(ps), hi * 100 / base_of(ps))
    add = max(0, text["h"][1]); total = res["h"][1] + add
    answer = "NOT VALID (control)" if not valid else "WITHIN +3 %" if total <= 3 else "ABOVE +3 %" if res["h"][0] > 3 else "NOT DECIDED, goes to Audit" if len(tags) > 1 else "NOT DECIDED"
    out.append(f"   {case}: upper ends {res['h'][1]:+.2f} % + {add:+.2f} % = {total:+.2f} % (room for the bars: {(3 - add) * res['h'][3] / 100:.1f} us, used up to {res['h'][2]:+.1f} us): {answer}"); return {"answer": answer, "lines": out}
def judge(case):
    """(answer, lines). The pairs of all windows are numbered on: the core rows first, then the variant's."""
    tags = [case] + ([f"{case}-more"] if os.path.exists(path(f"{case}-more")) else []); windows = {t: Window(t) for t in ["core", *tags]}
    faults = [f for w in windows.values() if (f := w.fault())]
    if faults: return faults[0], [f"-- {case}: {'; '.join(faults)}. No number is shown"]
    at, start = 0, {}
    for t, w in windows.items(): start[t] = at; at += len(w.rows)
    marks = {"pairs": [start[t] + n for t, w in windows.items() for n in w.marks["pairs"]], "load": False, "unknown": False}
    found = judged_twice(marks, at, lambda keep: variant(case, tags, windows, lambda t: lambda n: keep(start[t] + n)))
    if "closed" in found: return found["closed"], [f"-- {case}: {found['closed']}. No number is shown"]
    more = ["   20 further pairs, once: the pairs of both windows together, each window with its own control"] if len(tags) > 1 else []
    return found["all"]["answer"], [f"-- {case}: {WHAT[case]}", *more, *found["all"]["lines"], f"   {found['said']}"]
if __name__ == "__main__":
    what, arg = sys.argv[1:]
    if what == "complete": w = Window(arg); f = w.fault(); sys.exit(0 if w.marks and not (f or "").startswith("NOT") else 3)
    if what == "open": answer, lines = judge(arg); print("\n".join(lines)); sys.exit(0 if answer == "NOT DECIDED" and not os.path.exists(path(f"{arg}-more")) else 3)
    answers = {}
    for case in arg: answers[case], lines = judge(case); print("\n".join(lines))
    if any(not a.startswith(("CANNOT", "VOID", "NOT COMPLETE")) for a in answers.values()): print("\n".join(core(Window("core"), lambda n: True)[1])) # only when a variant shows numbers
    print("Simulator numbers."); sys.exit(0 if all(a.startswith("WITHIN") for a in answers.values()) else 3) # 1 is left to a crash
