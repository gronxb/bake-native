# d.py <folder> control | verdict | pairs: the table of row (d). Rules: RULES-D.md. "pairs" prints only how many pairs the verdict runs, from the control.
import math, random, re, sys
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
    return {name: [(med(p['old']), med(p['new'])) for p in g.values()] for name, g in t.items()}
percent = lambda p: [(b / a - 1) * 100 for a, b in p]; ms = lambda p: [b - a for a, b in p]
D, what = sys.argv[1:]
def beside(part): # the line of beside.mjs for this part; after an alarm nobody sees a number before Audit's decision is in <part>-audit.txt
    line = open(f'{D}/{part}-beside.txt', encoding='utf8').read().strip()
    if line.startswith('nothing of ours was seen beside it'): return line, True
    try: return line + '\n   Audit: ' + open(f'{D}/{part}-audit.txt', encoding='utf8').read().strip(), True
    except FileNotFoundError: return line, False
for part in ['d-control'] + ['d-verdict'] * (what == 'verdict'):
    line, open_ = beside(part)
    if not open_: print(line + '\nNO TABLE: this line goes to the coordinator first' if what != 'pairs' else line); sys.exit(5 if what == 'pairs' else 0)
if what != 'pairs': print(line)
base = table(f'{D}/d-control.txt', CONTROL)
main = {r: med([a for a, _ in p]) for r, p in base.items()} # the `main` time that 1.5 % and 10 % are taken from: the side "old" of the control, never the verdict
def rule(name): # (difference, limit, whole range of the control, its middle value)
    if half(ms(base[name])) <= 0.015 * main[name]: return percent, 3, 3, 1.5
    limit = min(0.1 * main[name], 0.001); return ms, limit, limit / 2, limit / 2
def steady(name): f, _, whole, middle = rule(name); x = f(base[name]); return max(map(abs, span(x))) <= whole and abs(med(x)) <= middle
def pairs(name): f, limit, _, _ = rule(name); return math.ceil(CONTROL * ((1.96 + 1.2816) * half(f(base[name])) / 1.96 / limit) ** 2) # 90 % chance that an equal side ends "within"
need = max([CONTROL] + [pairs(r) for r in ROWS if steady(r)]); need += need % 2
if what == 'pairs': print(need); sys.exit()
run = table(f'{D}/d-verdict.txt', need) if what == 'verdict' else base
print(f'== (d) numbers 2 to 100, warm process, ms per number, {len(run["unit"])} pairs, {what}')
for name in ROWS:
    f, limit, _, _ = rule(name); u, d = ('%', 1) if f is percent else ('ms', 5); p = run[name]; lo, hi = span(f(p)); good = steady(name); a, b = span(ms(p)); e, g = span(percent(p))
    v = ('control good' if good else 'CONTROL NOT GOOD') if what == 'control' else 'CANNOT ANSWER (control)' if not good else 'within' if hi <= limit else 'OVER' if lo > limit else 'CANNOT ANSWER'
    print(f'   {name:12} {med([x[0] for x in p]):.5f} -> {med([x[1] for x in p]):.5f} ms, {med(ms(p)):+.5f} [{a:+.5f}, {b:+.5f}] ms, {med(percent(p)):+.1f} [{e:+.1f}, {g:+.1f}] %, 1,000 numbers {med(ms(p)) * 1000:+.2f} ms; half width of the control {half(ms(base[name])) / main[name] * 100:.2f} % of {main[name]:.5f} ms: limit +{limit:.5g} {u}  {v}')
if what == 'control': print(f'   pairs of d-verdict: {need}' + ''.join(f', {r} {pairs(r)}' for r in ROWS))
