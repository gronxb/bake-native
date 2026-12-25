# bc.py c|b <folder> <pairs> control|verdict: the table.   bc.py proof|may-run-b <folder>: what Android compiled of our code. Rules: RULES-BC.md.
import gzip, random, re, sys
ROWS = {'unit': 3, 'KRW': 2, 'KRW name': 2, 'decimal': 2, 'sign always': 2} # processes per side and pair in (b); one in (c)
LIMIT_C, LIMIT_B = 0.01, 3 # ms for each number; %
B_CONTROL, B_MIDDLE = 6, 1.5 # %, Audit's rule for the control of (b): its largest distance from 0, and that of its middle value
MAPPING = {'old': '../run2/old-mapping.txt', 'new': '../pr2/b-mapping.txt'}
med = lambda x: (sorted(x)[len(x) // 2] + sorted(x)[(len(x) - 1) // 2]) / 2
def span(x): R = random.Random(1); b = sorted(med(R.choices(x, k=len(x))) for _ in range(4000)); return b[100], b[3899]
def compiled(D, v, state):
    name, code = None, {}
    for l in gzip.open(f'{D}/oat-{v}-{state}.gz', 'rt', errors='replace'):
        if m := re.match(r'\s*\d+: (?:\S+ )?([^\s(]+)\(.*dex_method_idx=(\d+)', l): name = (m[1], m[2]); code[name] = 0
        elif name and (m := re.match(r'\s*CODE: \(.*\bsize=(\d+)\)', l)): code[name] = int(m[1])
    return code
def proof(D):
    good, whole = True, True
    for v, mapping in MAPPING.items():
        real = {}
        for l in open(mapping, encoding='utf8'):
            if l[0] not in ' #': a, b = l.rstrip(':\n').split(' -> '); real[b] = a
        ours = lambda n: real.get(n.rsplit('.', 1)[0], n).startswith('com.bakenative.') and not real.get(n.rsplit('.', 1)[0], n).startswith('com.bakenative.examples')
        for state in ('installed', 'profile'):
            code = compiled(D, v, state); own = [s for (n, _), s in code.items() if ours(n)]; number = [s for (n, _), s in code.items() if n == 'com.bakenative.BakeNativeIntl.numberFormat']
            whole &= len(own) > 1000 and len(number) == 1
            print(f'{v:4} {state:10} ours compiled: {sum(s > 0 for s in own):5} of {len(own):5}   all: {sum(s > 0 for s in code.values()):5} of {len(code):5}   numberFormat(): {"compiled" if any(number) else "not compiled"}')
            good &= any(number) == (state == 'profile') and (state == 'installed' or sum(s > 0 for s in own) > 1000)
    print('(b) can run' if whole and good else '(b) CANNOT run' + ('' if whole else ': the dumps are not complete')); return whole, whole and good
def table(file, n, part):
    t = {}
    for l in open(file, encoding='utf8'):
        if not (m := re.match(r'(\d+) (old|new) INTLFIRST (.*?): first number \d+ ns, each after it (\d+) ns, list of 100 \d+ ns$', l)): sys.exit('unknown line: ' + l)
        t.setdefault(m[3], {}).setdefault(int(m[1]), {}).setdefault(m[2], []).append(int(m[4]) / 1e6)
    for name, k in ROWS.items():
        k = k if part == 'b' else 1; g = t.get(name, {})
        if sorted(g) != list(range(1, n + 1)) or any(sorted(p) != ['new', 'old'] or len(p['old']) != k or len(p['new']) != k for p in g.values()): sys.exit(f'{name}: INCOMPLETE')
    if set(t) != set(ROWS): sys.exit('an unknown row')
    return {name: [(med(p['old']), med(p['new'])) for p in t[name].values()] for name in ROWS}
what, D = sys.argv[1:3]
if what == 'proof': sys.exit(not proof(D)[0])
if what == 'may-run-b':
    sys.exit(0 if proof(D)[1] else '(b) does not run: the profile does not reach our code')
n, kind = int(sys.argv[3]), sys.argv[4]; difference = (lambda a, b: b - a) if what == 'c' else (lambda a, b: (b / a - 1) * 100); unit = 'ms' if what == 'c' else '%'; d = 4 if what == 'c' else 1
base = table(f'{D}/{what}-control.txt', n, what); run = table(f'{D}/{what}-verdict.txt', n, what) if kind == 'verdict' else None
print(f'== ({what}) each of numbers 2 to 100, new process, ' + ('as installed' if what == 'c' else "with the app's own profile") + f', {n} pairs, {kind}')
for name in ROWS:
    a, b = span([difference(*p) for p in base[name]]); off = max(abs(a), abs(b)); pairs = (run or base)[name]; x = [difference(*p) for p in pairs]; lo, hi = span(x)
    steady = off <= LIMIT_C if what == 'c' else off <= B_CONTROL and abs(med([difference(*p) for p in base[name]])) <= B_MIDDLE
    if run is None: v = 'control good' if steady else 'CONTROL NOT GOOD'
    elif not steady: v = 'CANNOT ANSWER (control)'
    else:
        extra, limit = (0, LIMIT_C) if what == 'c' else (off, LIMIT_B)
        v = 'within' if hi + extra <= limit else 'OVER' if lo - extra > limit else 'CANNOT ANSWER'; v += f' (control up to {off:.1f} % from 0)' if what == 'b' else ''
    print(f'   {name:12} {med([p[0] for p in pairs]):.4f} -> {med([p[1] for p in pairs]):.4f} ms, {med(x):+.{d}f} {unit} [{lo:+.{d}f}, {hi:+.{d}f}]  {v}')
