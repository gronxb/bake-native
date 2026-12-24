"""Added time per frame: the median over 40 pairs, with its 95 % range. Limit: 0.1 ms at the upper end, only for the `call-` rows and `host-fixed-layout-100`."""
import statistics as st, sys
def read(side):
    rows = {}
    for line in open(f"{sys.argv[1]}/{side}.txt"):
        pair, name, ns = line.split()
        rows.setdefault(name, {})[int(pair)] = float(ns)
    return rows
b, a, bad = read("before"), read("after"), False
if set(a) != set(b): sys.exit("the rows differ")
for name in b:
    if set(b[name]) != set(range(1, 41)) or set(a[name]) != set(b[name]): sys.exit(f"{name}: pairs are missing")
    d = sorted(a[name][i] - b[name][i] for i in b[name])
    # The 14th and the 27th of 40 sorted values enclose the median with 96 % probability.
    limited = name.startswith("call-") or name == "host-fixed-layout-100"
    above = limited and d[26] > 100_000
    bad |= above
    print(f"{name}: {st.median(b[name].values()) / 1000:.1f} -> {st.median(a[name].values()) / 1000:.1f} us, adds {st.median(d) / 1000:.1f} us (range {d[13] / 1000:.1f} to {d[26] / 1000:.1f}), {('limit 100 us: ' + ('ABOVE' if above else 'ok')) if limited else 'no limit'}")
sys.exit(bad)
