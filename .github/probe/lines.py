# Misses per frame by source line, from callgrind with --cache-sim: lines.py <file> <side> <case> <nodes> <frames>
import re, sys
path, side, case, nodes, frames = sys.argv[1:]; frames = int(frames); names = {}; cost = {}; fl = ''; skip = False; ev = []; last = 0
def name(kind, text):
    m = re.match(r'\((\d+)\)(?: (.*))?', text)
    if m[2]: names[kind, m[1]] = m[2]
    return names.get((kind, m[1]), '?')
for l in open(path, errors='ignore'):
    l = l.rstrip('\n')
    if l.startswith('events:'): ev = l.split()[1:]; continue
    m = re.match(r'(fl|fi|fe|cfi|cfl)=(.*)', l)
    if m:
        v = name('f', m[2])
        if m[1] in ('fl', 'fi', 'fe'): fl = v
        continue
    if l.startswith('calls='): skip = True; continue
    if not re.match(r'[+\-*\d]', l): continue
    p = l.split(); last = last if p[0] == '*' else last + int(p[0]) if p[0][0] in '+-' else int(p[0])
    if skip: skip = False; continue
    c = cost.setdefault((fl.split('/')[-1], last), [0] * len(ev))
    for i, v in enumerate(p[1:]): c[i] += int(v)
ix = {e: i for i, e in enumerate(ev)}; g = lambda c, *e: sum(c[ix[k]] for k in e)
D1, LL = ('D1mr', 'D1mw'), ('DLmr', 'DLmw'); tot = [sum(c[i] for c in cost.values()) for i in range(len(ev))]
print('MISS', side, case, nodes, 'Ir', round(g(tot, 'Ir') / frames), 'D1', round(g(tot, *D1) / frames), 'L2', round(g(tot, *LL) / frames))
by = {}
for (f, n), c in cost.items(): b = by.setdefault(f, [0, 0, 0]); b[0] += g(c, 'Ir'); b[1] += g(c, *D1); b[2] += g(c, *LL)
for f, b in sorted(by.items(), key=lambda x: -x[1][2])[:22]: print('MFILE', side, case, nodes, f, *(round(x / frames) for x in b))
for (f, n), c in sorted(cost.items(), key=lambda x: -g(x[1], *LL))[:45]: print('MLINE', side, case, nodes, f'{f}:{n}', *(round(x / frames) for x in (g(c, 'Ir'), g(c, *D1), g(c, *LL))))
