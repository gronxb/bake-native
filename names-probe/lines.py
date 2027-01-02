"""lines.py <bin head> <bin par> <mode> <app> <out>: each wrong line of the change, its page made small, and what main says on the small page."""
import subprocess, sys, os, re, glob
H, P, mode, app, O = sys.argv[1:]
def run(b, seed, flex, skip=(), **k):
    e = dict(os.environ, RV_TURN="1", RV_GEN=mode, RV_APP=app, RV_FLEX=flex, RV_FROM=seed, RV_ROUNDS="1", RV_SKIP=",".join(skip), **k)
    return subprocess.run([b, "--nocapture"], env=e, capture_output=True, text=True, errors="replace").stdout
LINE = re.compile(r"(?:test .*?\.\.\. )?W (\d+) (\d+) (\S+) ?(.*)")
def wrong(o): return [m for m in map(LINE.match, o.splitlines()) if m]
def shape(t):
    """Which fields differ, so that the small page keeps the same fault."""
    s = re.split(r"\bnew\b", t, maxsplit=1)
    if len(s) != 2: return t[:30]
    g = lambda x: dict(re.findall(r'(\w+): ("(?:[^"\\]|\\.)*"|\d+)', x)); a, b = map(g, s)
    return (t.split()[0], *sorted((k, "empty" if a.get(k) in ('""', None) else "set", "empty" if b.get(k) in ('""', None) else "set") for k in a.keys() | b.keys() if a.get(k) != b.get(k)))
seen = {}
for x in "01":
    for f in sorted(glob.glob(f"{O}/l-{mode}-{app}-{x}-?.txt")):
        for m in wrong(open(f, errors="replace").read()):
            if m[3] != "-": seen.setdefault((m[1], x, m[3]), m)
print(f"== {mode}, app={app}: {len(seen)} elements with a wrong line")
for (seed, flex, who), m in seen.items():
    want = shape(m[4]); print(f"#### {mode} app={app} seed {seed} step {m[2]} element {who} flex {flex}: {m[4][:600]}")
    print("  main on the whole page:", [(w[2], w[3], w[4][:420]) for w in wrong(run(P, seed, flex)) if w[2] == m[2]] or "right at that step")
    def bad(skip): return [w for w in wrong(run(H, seed, flex, skip)) if w[3] == who and shape(w[4]) == want]
    skip, todo = [], [f"{i}{k}" for i in range(30) for k in ("", "g", "h", "c")]
    while True:
        n = len(skip)
        for t in todo:
            if t not in skip and bad(skip + [t]): skip.append(t)
        if len(skip) == n: break
    w = bad(skip)[0]; at = w[2]; o = run(H, seed, flex, skip, RV_OPS="1")
    print("  small, step", at, ":", w[4][:600]); print("\n".join("  " + l[:300] for l in o.splitlines() if "OP " in l[:40]))
    print("  main on the small page:", [(v[2], v[3], v[4][:420]) for v in wrong(run(P, seed, flex, skip))] or "right at every step")
    for name, b in (("HERE", H), ("MAIN", P)): t = run(b, seed, flex, skip, RV_STOP=at); i = t.find("TREE"); print("  " + name); print("\n".join("   " + l[:420] for l in t[i:].splitlines() if not l.startswith(("COUNT", "test ", "W ", "P "))) if i >= 0 else "   no tree")
