# self_costs.py <folder> <tree> <tree>: own instructions of each function per commit, without what it calls
import re, sys
L, one, two = sys.argv[1:4]
def read(tree, n):
    names, fns, files = {}, {}, {}
    def name(kind, text):
        m = re.match(r"\((\d+)\)(?: (.*))?$", text)
        if m[2] is not None: names[kind, m[1]] = m[2]
        return names[kind, m[1]]
    fn = file = None; skip = False
    for line in open(f"{L}/out-{tree}-{n}"):
        line = line.rstrip("\n")
        if line.startswith("fn="): fn = re.sub(r"\[[0-9a-f]{8,}\]|::h[0-9a-f]{16}|'\d+$", "", name("fn", line[3:]))
        elif line[:3] in ("fl=", "fi=", "fe="): file = re.sub(r".*/(red|head)/native/rust/", "", name("file", line[3:]))
        elif line.startswith("cfn="): name("fn", line[4:])
        elif line.startswith(("cfi=", "cfl=")): name("file", line[4:])
        elif line.startswith("calls="): skip = True
        elif re.match(r"[-+*\d]\S* \d+$", line):
            if skip: skip = False; continue
            cost = int(line.split()[1]); fns[fn] = fns.get(fn, 0) + cost; files[fn, file] = files.get((fn, file), 0) + cost
    return fns, files
def per(tree):
    a, b = read(tree, 4), read(tree, 12)
    return [{k: (y.get(k, 0) - x.get(k, 0)) / 8 for k in {*x, *y}} for x, y in zip(a, b)]
p, q = per(one), per(two)
print("PROF totals", round(sum(p[0].values())), round(sum(q[0].values())))
for at, top in ((0, 20), (1, 24)):
    print("PROF", ["functions", "functions and the file of the line"][at])
    for k in sorted({*p[at], *q[at]}, key=lambda k: -abs(q[at].get(k, 0) - p[at].get(k, 0)))[:top]:
        x, y = p[at].get(k, 0), q[at].get(k, 0)
        print(f"PROF {x:11.0f} {y:11.0f} {y - x:+10.0f} {k if at == 0 else k[1][-50:] + ' in ' + str(k[0])[:110]}"[:230])
