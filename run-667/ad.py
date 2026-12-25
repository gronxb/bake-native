# ad.py a|d <folder> <pairs> control|verdict: the table. Rules: RULES-AD.md.
import random, re, sys
ROWS = {'a': dict.fromkeys(('unit', 'KRW', 'KRW name', 'decimal', 'sign always'), 3), 'd': {'unit': 3, 'KRW': 1, 'KRW name': 1, 'decimal': 3, 'sign always': 3}} # processes per side and pair
LIMIT = {'a': 1, 'd': 3}; CONTROL = {'a': 0.3, 'd': 3}; MIDDLE = {'a': 0.3, 'd': 1.5}; UNIT = {'a': 'ms', 'd': '%'}; WALL = 4 # ms, first number, wall time, all rows but unit
med = lambda x: (sorted(x)[len(x) // 2] + sorted(x)[(len(x) - 1) // 2]) / 2
def span(x): R = random.Random(1); b = sorted(med(R.choices(x, k=len(x))) for _ in range(4000)); return b[100], b[3899]
LINE = {'a': r'(\d+) (old|new) INTLFIRST (.*?): first number (\d+) ns, .* CPU of the first number (\d+) ns$', 'd': r'(\d+) (old|new) INTLBENCH (.*?): format .*? numbers 2 to 100 (\d+) ns$'}
def table(file, n, part): # {row: ([(old, new)] judged, [(old, new)] wall)}
    t = {}
    for l in open(file, encoding='utf8'):
        if not (m := re.match(LINE[part], l)): sys.exit('unknown line: ' + l)
        t.setdefault(m[3], {}).setdefault(int(m[1]), {}).setdefault(m[2], []).append((int(m[m.lastindex]) / 1e6, int(m[4]) / 1e6))
    if set(t) != set(ROWS[part]): sys.exit('INCOMPLETE: the rows are not the five')
    for name, k in ROWS[part].items():
        if sorted(t[name]) != list(range(1, n + 1)) or any(sorted(p) != ['new', 'old'] or len(p['old']) != k or len(p['new']) != k for p in t[name].values()): sys.exit(f'{name}: INCOMPLETE')
    return {name: [[tuple(med([x[i] for x in p[v]]) for v in ('old', 'new')) for p in g.values()] for i in (0, 1)] for name, g in t.items()}
what = sys.argv[1]; D, n, kind = sys.argv[2], int(sys.argv[3]), sys.argv[4]; difference = (lambda a, b: b - a) if what == 'a' else (lambda a, b: (b / a - 1) * 100); d = 3 if what == 'a' else 1; u = UNIT[what]
base = table(f'{D}/{what}-control.txt', n, what); run = table(f'{D}/{what}-verdict.txt', n, what) if kind == 'verdict' else None
print(f'== ({what}) ' + ('first number of a new process, as installed, CPU time' if what == 'a' else 'numbers 2 to 100, warm process') + f', {n} pairs, {kind}')
for name in ROWS[what]:
    c = [difference(*p) for p in base[name][0]]; steady = max(map(abs, span(c))) <= CONTROL[what] and abs(med(c)) <= MIDDLE[what]; pairs = (run or base)[name][0]; x = [difference(*p) for p in pairs]; lo, hi = span(x)
    v = ('control good' if steady else 'CONTROL NOT GOOD') if run is None else 'CANNOT ANSWER (control)' if not steady else 'within' if hi <= LIMIT[what] else 'OVER' if lo > LIMIT[what] else 'CANNOT ANSWER'
    print(f'   {name:12} {med([p[0] for p in pairs]):.4f} -> {med([p[1] for p in pairs]):.4f} ms, {med(x):+.{d}f} {u} [{lo:+.{d}f}, {hi:+.{d}f}]  {v}')
if what == 'a':
    print('   -- wall time of the first number')
    for name in ROWS['a']:
        w = (run or base)[name][1]; s = [p[1] for p in w]; lo, hi = span(s); o = [p[0] for p in w]; a, b = span(o)
        print(f'   {name:12} {med(o):.3f} [{a:.3f}, {b:.3f}] -> {med(s):.3f} [{lo:.3f}, {hi:.3f}] ms  ' + ('reported only' if run is None or name == 'unit' else f'within {WALL} ms' if hi <= WALL else f'OVER {WALL} ms' if lo > WALL else f'CANNOT ANSWER for {WALL} ms'))
