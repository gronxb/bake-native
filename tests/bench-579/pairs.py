"""Paired result per row: the median over 40 pairs of after/before - 1, with its 95 % range."""
import statistics as st, sys
out, bad = sys.argv[1], False
def read(side):
    rows = {}
    for line in open(f"{out}/{side}.txt"):
        pair, name, ns = line.split()
        rows.setdefault(name, {})[int(pair)] = float(ns)
    return rows
b, a = read("before"), read("after")
if set(a) != set(b): sys.exit("the rows differ")
for name in b:
    if set(b[name]) != set(range(1, 41)) or set(a[name]) != set(b[name]): sys.exit(f"{name}: pairs are missing")
    r = sorted(a[name][i] / b[name][i] - 1 for i in b[name])
    d = sorted(a[name][i] - b[name][i] for i in b[name])
    # The 14th and the 27th of 40 sorted values enclose the median with 96 % probability.
    text = f"{name}: {st.median(b[name].values()):.0f} -> {st.median(a[name].values()):.0f} ns, {st.median(r):+.2%} (range {r[13]:+.2%} to {r[26]:+.2%})"
    if name == "transition-observed":
        # The change adds an event here on purpose. Audit's limit, set before the run: the upper end of the range of
        # the added time is at most 0.1 ms per frame.
        above = d[26] > 100_000
        bad |= above
        print(f"{text}, adds {st.median(d) / 1000:.1f} us per frame (range {d[13] / 1000:.1f} to {d[26] / 1000:.1f}), limit 100 us at the upper end: {'ABOVE' if above else 'ok'}")
        continue
    above = st.median(r) > 0.03
    bad |= above
    print(f"{text}, limit +3 %: {'ABOVE' if above else 'ok'}")
sys.exit(bad)
