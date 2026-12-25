# d.py <folder> control | verdict | pairs: the table of row (d). Rules: RULES-D.md. "pairs" prints only how many pairs the verdict runs, from the control.
import math, os, random, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
from judge import judge
ROWS = {'unit': 3, 'KRW': 1, 'KRW name': 1, 'decimal': 3, 'sign always': 3} # processes per side and pair
CONTROL = 160 # pairs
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
    return {name: {i: (med(p['old']), med(p['new'])) for i, p in sorted(g.items())} for name, g in t.items()}
percent = lambda p: [(b / a - 1) * 100 for a, b in p]; ms = lambda p: [b - a for a, b in p]
D, what = sys.argv[1:]
some = lambda t, keep: {r: [v for i, v in t[r].items() if keep(i)] for r in ROWS} # the pairs that keep() lets through
def rule(p): # the limit that the control of one row chooses; "main" is the `main` time that 1.5 % and 10 % are taken from: the side "old" of the control, never the verdict
    main = med([a for a, _ in p]); limit = min(0.1 * main, 0.001); share = half(ms(p)) / main * 100
    f, limit, whole, middle, width = (percent, 3, 3, 1.5, 0.03 * main) if share <= 1.5 else (ms, limit, limit / 2, limit / 2, limit)
    x = f(p); good = max(map(abs, span(x))) <= whole and abs(med(x)) <= middle
    need = math.ceil(CONTROL * ((1.96 + 1.2816) * half(x) / 1.96 / limit) ** 2) # 90 % chance that an equal side ends "within"
    return dict(f=f, limit=limit, width=width, good=good, need=need, main=main, share=share)
control = table(f'{D}/d-control.txt', CONTROL)
def judged(keep): p = some(control, keep); r = {name: rule(x) for name, x in p.items()}; return {'answer': {name: 'control good' if x['good'] else 'CONTROL NOT GOOD' for name, x in r.items()}, 'rules': r, 'pairs': p}
all_, without, said, marked = judge(D, 'd-control', CONTROL, judged); a, b = all_['rules'], without['rules']
R = {name: {**min(a[name], b[name], key=lambda r: r['width']), 'good': a[name]['good'] and b[name]['good'], 'need': max(a[name]['need'], b[name]['need'])} for name in ROWS} # of the two verdicts the narrower limit and the larger number of pairs
need = max([CONTROL] + [r['need'] for r in R.values() if r['good']]); need += need % 2
if what == 'pairs': print(need); sys.exit()
print(said)
if what == 'verdict':
    run = table(f'{D}/d-verdict.txt', need)
    def answer(p, r): lo, hi = span(r['f'](p)); return 'CANNOT ANSWER (control)' if not r['good'] else 'within' if hi <= r['limit'] else 'OVER' if lo > r['limit'] else 'CANNOT ANSWER'
    def judged(keep): p = some(run, keep); return {'answer': {name: answer(x, R[name]) for name, x in p.items()}, 'pairs': p}
    all_, without, said, marked = judge(D, 'd-verdict', need, judged); print(said)
print(f'== (d) numbers 2 to 100, warm process, ms per number, {need if what == "verdict" else CONTROL} pairs, {what}')
for name, r in R.items():
    for label, x in ((name, all_), ('  not marked', without))[:1 + marked]:
        p = x['pairs'][name]; (a, b), (e, g) = span(ms(p)), span(percent(p)); u, limit = ('%', 3) if r['f'] is percent else ('ms', r['limit'])
        print(f'   {label:12} {med([v[0] for v in p]):.5f} -> {med([v[1] for v in p]):.5f} ms, {med(ms(p)):+.5f} [{a:+.5f}, {b:+.5f}] ms, {med(percent(p)):+.1f} [{e:+.1f}, {g:+.1f}] %, 1,000 numbers {med(ms(p)) * 1000:+.2f} ms; half width of the control {r["share"]:.2f} % of {r["main"]:.5f} ms: limit +{limit:.5g} {u}  {x["answer"][name]}')
if what == 'control': print(f'   pairs of d-verdict: {need}' + ''.join(f', {n} {r["need"]}' for n, r in R.items()))
