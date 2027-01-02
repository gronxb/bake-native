"""fieldrule.py <kind> <way> <folder> <first seed>: counts of both rules, and what one rule has and the other has not. Exit 1 unless the new rule has 30 found and 0 missed."""
import sys, glob
kind, way, out, first = sys.argv[1:]
def read(rule):
    cal, ways, no, ended = {}, {}, {}, 0
    for f in sorted(glob.glob(f"{out}/{rule}-{kind}-{first}-?.txt")):
        for l in open(f, errors="replace"):
            p = l.split()
            if l.startswith("CAL "): cal[(p[2], p[3], p[4])] = p[5]
            elif l.startswith("WAY "): ways[(p[2], p[3], p[4])] = " ".join(p[5:])
            elif l.startswith("NOWAY "): no[(p[2], p[3], p[4])] = "CHANGED" if "CHANGED" in l else "same"
            elif l.startswith("test result: ok"): ended += 1
    return cal, ways, no, ended
old, new = read("old"), read("final")
count = lambda d, v: sum(x == v for x in d.values())
for name, r in (("old", old), ("final", new)):
    print(f"RULE {name}, {kind}, {way}: found {count(r[0], 'found')}, MISSED {count(r[0], 'MISSED')}, no way: same {count(r[2], 'same')}, CHANGED OUTPUT {count(r[2], 'CHANGED')}, through a field {sum('names the field' in w for w in r[1].values())}, ended {r[3]} of 4")
moved = [k for k in new[1] if k in old[2]]
print(f"MOVED {kind}, {way}: from no way to a way {len(moved)}: output changed {sum(old[2][k] == 'CHANGED' for k in moved)}, same {sum(old[2][k] == 'same' for k in moved)}; of them found {sum(new[0].get(k) == 'found' for k in moved)}")
# A page stops at its first case, so a case can also be gone because its page stopped earlier.
stop = {k[0]: int(k[1]) for k in new[0]}
gone = [k for k in old[0] if k not in new[0]]
away = [k for k in gone if not (k[0] in stop and stop[k[0]] <= int(k[1]))]
for v in ("found", "MISSED"):
    print(f"AWAY {kind}, {way}: old {v}, and the new rule has no case on that page up to that step: {sum(old[0][k] == v for k in away)}; stopped at another case first: {sum(old[0][k] == v for k in gone if k not in away)}")
for k in away[:20]: print("  away", *k, old[0][k], old[1].get(k))
for k, v in list(new[0].items()):
    if v == "MISSED": print("  missed", *k, new[1].get(k))
for k, v in list(new[2].items()):
    if v == "CHANGED": print("  changed without a way", *k)
left = [l.split() for f in sorted(glob.glob(f"{out}/final-{kind}-{first}-?.txt")) for l in open(f, errors="replace") if l.startswith("LEFT ")]
differs = [l for l in left if l[5] != "same"]
print(f"LEFT {kind}, {way}: text and reader that lose their way because the label is hidden: {len(left)} on {len({l[1] for l in left})} pages; the reader says the same {len(left) - len(differs)}, DIFFERS {len(differs)}")
for l in differs[:20]: print("  differs", *l[1:])
sys.exit(bool(differs) or not (count(new[0], "found") >= 30 and count(new[0], "MISSED") == 0 and new[3] == 4))
