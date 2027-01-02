"""why.py <kind> <way> <files>: the cases of the old rule by what the new rule says. Exit 1 when an old `found` has no way at all in the new rule, or a file did not end."""
import sys, re, collections
kind, way, files = sys.argv[1], sys.argv[2], sys.argv[3:]; cal, why, ended = {}, {}, 0
for f in files:
    for l in open(f, errors="replace"):
        p = l.split()
        if l.startswith("CAL "): cal[tuple(p[2:5])] = p[5]
        elif l.startswith("WHY "): why[tuple(p[1:4])] = [x.strip() for x in l.split("|")[1:]]
        elif l.startswith("test result: ok"): ended += 1
n = collections.Counter(); show = collections.defaultdict(list)
for k, verdict in cal.items():
    same, other, old = why[k]
    shape = "the same way" if same != "NONE" else "NO WAY" if other == "NONE" else re.sub(r"\b(\d+|page)\b", "#", other)
    n[(verdict, shape)] += 1; show[(verdict, shape)].append((*k, "old:", old, "| new:", other))
print(f"WHY {kind}, {way}: cases {len(cal)}, ended {ended} of {len(files)}")
for (v, s), c in sorted(n.items(), key=lambda t: -t[1]):
    print(f"  old {v}: {c} x {s}")
    if s != "the same way":
        for e in show[(v, s)][:4]: print("     ", *e)
sys.exit(not (ended == len(files) and len(cal) > 0 and not any(v == "found" and s == "NO WAY" for v, s in n)))
