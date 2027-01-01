"""lines.py <few.out> <many.out> <commits between> <title>: own instructions of one commit, by function and by source line."""
import re, sys
def read(path):
    names, lines, fns = {}, {}, {}
    f = fn = ""; at = 0; skip = False
    def name(kind, text):
        m = re.match(r"\((\d+)\)(?: (.*))?$", text)
        if m[2] is not None: names[kind, m[1]] = m[2]
        return names[kind, m[1]]
    for line in open(path, errors="replace"):
        line = line.rstrip("\n")
        if (m := re.match(r"(fl|fi|fe|fn|cfi|cfl|cfn|ob|cob)=(.*)$", line)):
            k, v = m[1], name({"fn": "fn", "cfn": "fn", "ob": "ob", "cob": "ob"}.get(m[1], "fl"), m[2])
            if k in ("fl", "fi", "fe"): f = v
            elif k == "fn": fn = v
        elif line.startswith("calls="): skip = True
        elif (m := re.match(r"([+\-*]?\d*) (\d+)$", line)):
            p = m[1]; at = at if p == "*" else at + int(p) if p[0] in "+-" else int(p)
            if skip: skip = False; continue
            c = int(m[2]); lines[f, at] = lines.get((f, at), 0) + c; fns[fn] = fns.get(fn, 0) + c
    return lines, fns
few, many, n, title = read(sys.argv[1]), read(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
for what, a, b in (("line", few[0], many[0]), ("function", few[1], many[1])):
    d = sorted((((b.get(k, 0) - a.get(k, 0)) / n, k) for k in a.keys() | b.keys()), key=lambda x: -x[0])
    print(f"== {title}: by {what}, {sum(x for x, _ in d):.0f} for one commit")
    for v, k in d[:45]:
        k = k if isinstance(k, str) else f"{k[0]}:{k[1]}"
        print(f"PROF {v:10.0f}  " + re.sub(r"::h[0-9a-f]{16}", "", re.sub(r"^.*?/(par|head)/native/rust/|^/rustc/[0-9a-f]+/", "", k))[:200])
