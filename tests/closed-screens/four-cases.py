"""The result of four-cases.sh, with the rules of four-cases.md."""
import re, statistics as st, sys
MODES = ['none', 'collect', 'purge', 'both']
def run(block, mode):
    d = f'{sys.argv[1]}/{block}-{mode}'
    m = {l.split()[0]: [int(v) / 1024 for v in l.split()[1:5]] for l in open(f'{d}/memory.txt').readlines()[1:]}
    ms = re.search(r'collectMs=(\d+) purgeMs=(\d+) purged=(\S+)', open(f'{d}/log.txt').read())
    if mode in ('purge', 'both') and ms[3] != '1': sys.exit(f'{d}: mallopt refused the purge ({ms[3]})')
    return m, int(ms[1]), int(ms[2])
runs = {mode: [run(b, mode) for b in range(1, 6)] for mode in MODES}
show = lambda v: f'{st.median(v):6.1f} [{min(v):.1f} to {max(v):.1f}]'
left = {}
print('MB above the memory after one closed screen: median [lowest to highest] of 5 runs')
for mode, rs in runs.items():
    idle = [m['idle'][2] - m['again'][2] for m, _, _ in rs]
    left[mode] = [m['acted'][2] - m['again'][2] for m, _, _ in rs]
    print(f"{mode:8} occupied before {show(idle)}  after {show(left[mode])}  | native in use after {show([m['acted'][3] - m['again'][3] for m, _, _ in rs])}"
          f"  | occupied after, total {show([m['acted'][2] for m, _, _ in rs])}  | collection {show([c for _, c, _ in rs])} ms, purge {show([p for _, _, p in rs])} ms")
print('Native memory in use (allocated), MB: right after the 20 screens, and just before the step')
for mode, rs in runs.items():
    print(f"{mode:8} {show([m['closed'][3] for m, _, _ in rs])}  ->  {show([m['idle'][3] for m, _, _ in rs])}")
before = [st.median([m['idle'][2] - m['again'][2] for m, _, _ in runs[mode]]) for mode in MODES]
print('the runs count' if max(before) - min(before) <= 5 else 'DOES NOT COUNT: the cases differ before the step')
for mode in MODES[1:]:
    gain = st.median(left['none']) - st.median(left[mode])
    print(f"{mode:8} gives back {gain:5.1f} MB more than nothing:", 'YES' if gain >= 10 and max(left[mode]) < min(left['none']) else 'no' if gain < 5 else 'UNCLEAR')
