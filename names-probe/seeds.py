"""seeds.py <logs>: the wrong lines of the change next to those of main. A line that only the change has was right on main."""
import glob, re, sys
O = sys.argv[1]; left = {}
def faults(lines):
    """Each field that differs from a new page, so a right name with a wrong role is not the same as a wrong name."""
    out = set()
    for kind, _, text in lines:
        if kind != "name": out.add(kind); continue
        sides = re.split(r"\bnew\b", text, maxsplit=1)
        get = lambda t: dict(re.findall(r'(\w+): ("(?:[^"\\]|\\.)*"|\d+)', t))
        if len(sides) != 2: out.add("other: " + text[:80]); continue
        x, y = map(get, sides); diff = {k for k in x.keys() | y.keys() if x.get(k) != y.get(k)}
        out |= diff or {"other: " + text[:80]}
    return out
def only_change(h, p): return [k for k in h if not faults(h[k]) <= faults(p.get(k, []))]
def calibrate():
    """One element whose role is wrong on both commits and whose name is wrong only with the change, and the cases around it."""
    line = lambda role, label, words="": [("name", "0", f'page has A {{ role: {role}, label: "{label}", error: "" }} new Some(A {{ role: 3, label: "w", error: "" }})')] + ([("words", "0", words)] if words else [])
    main, k = line(0, "w"), (1, 1, "0")
    for what, change, want in [("the name too", line(0, ""), 1), ("the same", main, 0), ("the role right, the name wrong", line(3, ""), 1),
                               ("the words too", line(0, "w", "host words x"), 1), ("less wrong", [], 0)]:
        got = len(only_change({k: change} if change else {}, {k: main})); assert got == want, (what, got, want)
    assert len(only_change({k: line(0, "")}, {})) == 1
    print("counter: 6 of 6 calibration cases as they should be")
calibrate()
def read(app, tree, mode):
    out, ended, count = {}, 0, {}
    for x in "01":
        s = open(f"{O}/{app}-{tree}-{mode}-{x}.txt", errors="replace").read(); ended += "\ntest result: ok" in s
        for l in s.splitlines():
            m = re.match(r"(?:test .*?\.\.\. )?W (\d+) (\d+) (\S+) ?(.*)", l)
            if m: out.setdefault((int(m[1]), int(m[2]), m[3]), []).append(("words" if "host words" in l else "name", x, m[4]))
            if l.startswith("PANIC"): out.setdefault((l[:60], 0, "panic"), []).append(("panic", x, l[:200]))
        for k, v in re.findall(r'"([^"]+)": (\d+)', s): count[k] = count.get(k, 0) + int(v)
    return out, ended, count
for app in "10":
    print("-- pages that an app can build" if app == "1" else "-- all pages, also with for, htmlFor, type")
    for mode in ("pend", "class", "on", "show"):
        (h, eh, ch), (p, ep, cp) = read(app, "head", mode), read(app, "par", mode)
        assert eh == ep == 2 and ch.get("ROUNDS") == cp.get("ROUNDS") == 3000, f"{app} {mode}: ended {eh} and {ep} of 2, {ch.get('ROUNDS')} and {cp.get('ROUNDS')} of 3000 rounds: no result"
        other = [k for k in h if k in p and k not in only_change(h, p) and sorted(v[2] for v in h[k]) != sorted(v[2] for v in p[k])]
        kinds = lambda d, k: sum(any(v[0] == k for v in vs) for vs in d.values())
        only = only_change(h, p)
        print(f"{mode}, {ch['ROUNDS']} rounds on each: change {len(h)} wrong (words {kinds(h, 'words')}, name {kinds(h, 'name')}), main {len(p)} (words {kinds(p, 'words')}, name {kinds(p, 'name')}); right on main and wrong with the change {len(only)}; the same fields wrong on both, with other values {len(other)}; ended {eh} and {ep} of 2; looks {ch.get('LOOKS')} and {cp.get('LOOKS')}")
        print("   the mark of a change below, after each commit:", *(f"{who} {c.get('RULE broken marks')} broken in {c.get('RULE commits with a broken mark')} of {c.get('RULE commits')} commits, {c.get('RULE boxes looked at')} boxes looked at;" for who, c in (("change", ch), ("main", cp))))
        for k in other[:6]: print("   OTHER VALUES", k, [v[2][:300] for v in h[k]], "| main:", [v[2][:300] for v in p[k]])
        for k in only[:12]: print("   ONLY THE CHANGE", k, h[k][0][2][:400], "| main has here:", [v[2][:200] for v in p.get(k, [])])
        if app == "1":
            for k in h: left.setdefault((k[0], h[k][0][1], k[2]), 1)
            if mode in ("pend", "show"): print("   counts", {k: v for k, v in sorted(ch.items()) if re.match("SHOW|PEND a", k)})
open(f"{O}/left.txt", "w").write("".join(f"{s} {x} {w}\n" for s, x, w in sorted(left, key=str) if isinstance(s, int)))
