"""What ran beside a window: the shared looks between its pairs. b015's `beside.mjs` sees our own processes and turns of lanes, `cleaned.py` the
owner's cleaning job. Both are asked here only: once before the first pair and between two pairs; beside.mjs once more after the last one.
LANES names the local list of lanes. A failed look is written down as `unknown`; it never stops a window that has begun."""
import json, os, subprocess, sys
import cleaned, loads
D = os.path.dirname(os.path.abspath(__file__))
def node(*a): return subprocess.run(["node", f"{D}/beside/beside.mjs", *a], capture_output=True, text=True)
class Watch:
    def __init__(self, folder, tag, total):
        self.state, self.total, self.n, self.cleaned, self.failed, self.runs, self.last = f"{folder}/beside-{tag}.json", total, 0, [], False, [], []
        if os.path.exists(self.state): os.remove(self.state) # of a window that ended before its first pair: its raw file does not exist
        r = node("look", self.state, os.environ["LANES"])
        if r.returncode: sys.exit(f"STOP: the first look failed, nothing measured: {r.stderr.strip()}")
        self.log = cleaned.log_path(); self.wrote = cleaned.changed(self.log)
    def after(self, name, runs):
        """After a pair. Gives its number, from 1 in the order they ran."""
        self.n += 1; self.failed |= node("look", self.state, os.environ["LANES"]).returncode != 0
        self.runs += [(f"pair {self.n}, {name}, side {g['side']}", g["t"], g["load"]) for g in runs]
        self.last.append((name, runs[-1]["side"]))
        if self.n < self.total: # the cleaning job only between two pairs, not after the last
            self.wrote, mark = cleaned.beside(self.wrote, f"{self.n}, {name}, load {runs[0]['load']:.1f} and {runs[1]['load']:.1f}", self.log)
            if mark: self.cleaned.append(self.n); print(mark, flush=True)
        return self.n
    def services(self):
        """The starts of the standing services, which mark nothing: a line for each set, by the side that ran last before the look. The limit is that of standing.mjs."""
        try: looks, lines = json.load(open(self.state))["looks"], []
        except (OSError, ValueError, KeyError): return ["starts of standing services: could not be counted, to Audit with the verdict"] # never loses a window
        for name in dict.fromkeys(n for n, _ in self.last):
            sides = {s: 0 for n, s in self.last if n == name}
            for (n, s), found in zip(self.last, looks):
                if n == name: sides[s] += sum(1 for one in found if one.get("service"))
            uneven = sum(sides.values()) >= 10 and max(sides.values()) > 1.5 * min(sides.values())
            lines.append(f"starts of standing services, no marks, {name}: {', '.join(f'{s} {c}' for s, c in sides.items())}{'. UNEVEN, to Audit with the verdict' if uneven else ''}")
        return lines
    def end(self):
        """The marks of the window, for its raw file. Printed without any number of the row."""
        r = node("marks", self.state, str(self.total)); m = json.loads(r.stdout) if not r.returncode else {"pairs": [], "load": False, "looks": 0}
        found = {"set": "marks", "pairs": sorted({*m["pairs"], *self.cleaned}), "load": m["load"], "unknown": bool(m.get("unknown") or self.failed or m["looks"] != self.total), "looks": m["looks"], "cleaned": self.cleaned}
        print("\n".join([*loads.jumps(self.runs), *self.services()])); print(f"marked pairs: {found['pairs'] or 'none'}, load of ours: {found['load']}, a look failed: {found['unknown']}", flush=True); return found
