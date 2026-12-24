"""Paired result: median over the pairs of after/before - 1. The limit is 3 % for every row."""
import statistics as st, sys
out, bad = sys.argv[1], False
def read(side):
    rows = {}
    for line in open(f"{out}/{side}.txt"):
        pair, name, ns = line.split()
        rows.setdefault(name, {})[int(pair)] = int(ns)
    return rows
b, a = read("before"), read("after")
for name in b:
    if set(b[name]) != set(range(1, 41)) or set(a[name]) != set(b[name]): sys.exit(f"{name}: pairs are missing")
    r = sorted(a[name][i] / b[name][i] - 1 for i in b[name])
    m = st.median(r); bad |= m > 0.03
    print(f"{name}: {st.median(b[name].values()):.0f} -> {st.median(a[name].values()):.0f} ns, median of 40 pairs {m:+.2%} (middle half {r[10]:+.2%} to {r[29]:+.2%}), limit +3 %: {'ABOVE' if m > .03 else 'ok'}")
sys.exit(bad)
