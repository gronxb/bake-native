# d.py <folder> control | verdict | pairs: the table of row (d). Rules: RULES-D.md. "pairs" prints only how many pairs the verdict runs, from the control.
import math, random, re, sys
ROWS = {'unit': 3, 'KRW': 1, 'KRW name': 1, 'decimal': 3, 'sign always': 3} # processes per side and pair
CONTROL = 160; DEAR = 0.03 # pairs of the control; ms per number on main from which a row has the limit for dear rows
med = lambda x: (sorted(x)[len(x) // 2] + sorted(x)[(len(x) - 1) // 2]) / 2
def span(x): R = random.Random(1); b = sorted(med(R.choices(x, k=len(x))) for _ in range(4000)); return b[100], b[3899]
half = lambda x: (span(x)[1] - span(x)[0]) / 2
def table(file, n): # {row: [(old, new)]}, ms per number
    t = {}
    for l in open(file, encoding='utf8'):
        if not (m := re.match(r'(\d+) (old|new) INTLBENCH (.*?): format .*? numbers 2 to 100 (\d+) ns$', l)): sys.exit('unknown line: ' + l)
        t.setdefault(m[3], {}).setdefault(int(m[1]), {}).setdefault(m[2], []).append(int(m[4]) / 99e6)
    if set(t) != set(ROWS): sys.exit('INCOMPLETE: the rows are not the five')
    for name, k in ROWS.items():
        if sorted(t[name]) != list(range(1, n + 1)) or any(sorted(p) != ['new', 'old'] or len(p['old']) != k or len(p['new']) != k for p in t[name].values()): sys.exit(f'{name}: INCOMPLETE')
        if any(x <= 0 for p in t[name].values() for v in p.values() for x in v): sys.exit(f'{name}: no time could be measured')
    return {name: [(med(p['old']), med(p['new'])) for p in g.values()] for name, g in t.items()}
percent = lambda p: [(b / a - 1) * 100 for a, b in p]; ms = lambda p: [b - a for a, b in p]
D, what = sys.argv[1:]; base = table(f'{D}/d-control.txt', CONTROL); inPercent = half(percent(base['unit'])) <= 1.5
def rule(name): # (difference, limit, whole range of the control, its middle value)
    if med([p[0] for p in base[name]]) >= DEAR: return ms, 0.01, 0.005, 0.005
    return (percent, 3, 3, 1.5) if inPercent else (ms, 0.001, 0.0005, 0.0005)
def steady(name): f, _, whole, middle = rule(name); x = f(base[name]); return max(map(abs, span(x))) <= whole and abs(med(x)) <= middle
def pairs(name): f, limit, _, _ = rule(name); return math.ceil(CONTROL * ((1.96 + 1.2816) * half(f(base[name])) / 1.96 / limit) ** 2) # 90 % chance that an equal side ends "within"
need = max([CONTROL] + [pairs(r) for r in ROWS if steady(r)]); need += need % 2
if what == 'pairs': print(need); sys.exit()
run = table(f'{D}/d-verdict.txt', need) if what == 'verdict' else base
print(f'== (d) numbers 2 to 100, warm process, ms per number, {len(run["unit"])} pairs, {what}; half width of `unit` in the control {half(percent(base["unit"])):.2f} %: limit ' + ('+3 %' if inPercent else '+0.001 ms'))
for name in ROWS:
    f, limit, _, _ = rule(name); u, d = ('%', 1) if f is percent else ('ms', 5); p = run[name]; lo, hi = span(f(p)); good = steady(name); a, b = span(ms(p)); e, g = span(percent(p))
    v = ('control good' if good else 'CONTROL NOT GOOD') if what == 'control' else 'CANNOT ANSWER (control)' if not good else 'within' if hi <= limit else 'OVER' if lo > limit else 'CANNOT ANSWER'
    print(f'   {name:12} {med([x[0] for x in p]):.5f} -> {med([x[1] for x in p]):.5f} ms, {med(ms(p)):+.5f} [{a:+.5f}, {b:+.5f}] ms, {med(percent(p)):+.1f} [{e:+.1f}, {g:+.1f}] %, 1,000 numbers {med(ms(p)) * 1000:+.2f} ms; limit +{limit} {u}  {v}')
if what == 'control': print(f'   pairs of d-verdict: {need}' + ''.join(f', {r} {pairs(r)}' for r in ROWS))
