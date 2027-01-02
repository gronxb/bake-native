"""places.py <change files prefix> <main files prefix>: which pages differ from a new page in places only, on both commits."""
import glob, re, sys
def read(prefix):
    out = {}
    for f in glob.glob(prefix + "*.txt"):
        flex = f[-7]
        for l in open(f, errors="replace"):
            m = re.match(r"(?:test rv_final \.\.\. )?P (\d+) (\d+) strict (\w+) repaired (\w+) stays (\w+) names (\w+) ?(.*)", l)
            if m: out[flex, int(m[1]), int(m[2])] = (m[3] == "true", m[4] == "true", sorted(c for c in m[7].split(",") if c and not c.startswith("SetA11y")), m[7], m[5] == "true", m[6] == "true")
    return out
new, old = read(sys.argv[1]), read(sys.argv[2])
good = {k for k, v in new.items() if k in old and v[0] and v[1] and v[2] == old[k][2]}
seeds = lambda s: {k[:2] for k in s}
print(f"  places differ: change {len(new)} pages in {len(seeds(new))} seeds, main {len(old)} pages in {len(seeds(old))} seeds")
print(f"  old layout (main has it on the same page, nothing else differs, equal calls): {len(good)} pages in {len(seeds(good))} seeds")
stay = {k for k, v in new.items() if k not in good and k in old and v[4] and v[5] and old[k][4]}
print(f"  a view that stays (known, main has it on the same page, names equal): {len(stay)} pages in {len(seeds(stay))} seeds")
bad = sorted(set(new) - good - stay); print(f"  ERRORS, on the change and not in that class: {len(bad)}")
for k in bad[:30]: print("   ", k, "strict, repaired:", new[k][:2], new[k][3], "| main:", old.get(k))
print("  each of them by page:", sorted(seeds(stay)))
only = sorted(k for k in old if k not in new); print(f"  only on main: {len(only)}, of them strict {sum(old[k][0] for k in only)}", only[:8])
raise SystemExit(1 if bad else 0)
