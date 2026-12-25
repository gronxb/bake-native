# cost.py <folder> <pairs> control|verdict: the table. Rules: RULES-COST.md.
import random, re, sys
med = lambda x: (sorted(x)[len(x) // 2] + sorted(x)[(len(x) - 1) // 2]) / 2
def span(x): R = random.Random(1); b = sorted(med(R.choices(x, k=len(x))) for _ in range(4000)); return b[100], b[3899]
KO = {'first': 'first formatter and number', 'list': 'list of 100', 'later': 'each later formatter'}; ZH = ('tw-1', 'tw-2', 'hant-1', 'hant-2')
def read(file, n, kinds):
    ko, zh, starts = {}, {}, 0
    for l in open(file, encoding='utf8'):
        if m := re.fullmatch(r'(\d+) (base|new) INTLCOST ko first (\d+) list (\d+) later (\d+) length (\d+)\n', l): ko.setdefault(int(m[1]), {}).setdefault(m[2], []).append(dict(zip(KO, (int(x) / 1e6 for x in m.groups()[2:5]))))
        elif m := re.fullmatch(r'(\d+) new INTLCOST ((?:tw|hant)-[12]) ko (\d+) zh (\d+) later ko (\d+) zh (\d+)\n', l): zh.setdefault(m[2], {}).setdefault(int(m[1]), []).append([(int(m[4]) - int(m[3])) / 1e6, (int(m[6]) - int(m[5])) / 1e6])
        elif re.fullmatch(r'\d+ first-start INTLCOST ko first \d+ list \d+ later \d+ length \d+\n', l): starts += 1
        else: sys.exit('unknown line: ' + l)
    want = list(range(1, n + 1))
    if sorted(ko) != want or starts != 2 * n or any(sorted(p) != ['base', 'new'] or len(p['base']) != 3 or len(p['new']) != 3 for p in ko.values()): sys.exit('ko-KR: INCOMPLETE')
    if sorted(zh) != sorted(kinds) or any(sorted(g) != want or any(len(x) != 1 for x in g.values()) for g in zh.values()): sys.exit('zh-TW: INCOMPLETE')
    return ko, zh
D, n, kind = sys.argv[1], int(sys.argv[2]), sys.argv[3]; base, _ = read(f'{D}/control.txt', n, ()); run, zh = read(f'{D}/verdict.txt', n, ZH) if kind == 'verdict' else (None, None)
print(f'== ko-KR, 97667d187 against {"itself" if run is None else "the merge with #1137"}, {n} pairs')
for key, name in KO.items():
    sides = lambda t: [tuple(med([x[key] for x in p[v]]) for v in ('base', 'new')) for p in t.values()]
    c = [(b / a - 1) * 100 for a, b in sides(base)]; good = max(map(abs, span(c))) <= 3 and abs(med(c)) <= 1.5; pairs = sides(run or base); x = [(b / a - 1) * 100 for a, b in pairs]; lo, hi = span(x)
    v = ('control good' if good else 'CONTROL NOT GOOD') if run is None else 'CANNOT ANSWER (control)' if not good else 'within' if hi <= 3 else 'OVER' if lo > 3 else 'CANNOT ANSWER'
    print(f'   {name:28} {med([p[0] for p in pairs]):.4f} -> {med([p[1] for p in pairs]):.4f} ms, {med([b - a for a, b in pairs]):+.4f} ms, {med(x):+.1f} % [{lo:+.1f}, {hi:+.1f}]  {v}')
if zh:
    print(f'== more than ko-KR in the same process, the merge, {n} pairs of processes with both orders, limit 0.1 ms')
    for i, name in enumerate(('first formatter and number', 'each later formatter')):
        t = {k: [(zh[k + '-1'][p][0][i] + zh[k + '-2'][p][0][i]) / 2 for p in range(1, n + 1)] for k in ('tw', 'hant')}
        for k, label in (('tw', 'zh-TW'), ('hant', 'zh-Hant-TW')):
            lo, hi = span(t[k]); v = 'for information' if k == 'hant' else 'within' if hi <= 0.1 else 'OVER' if lo > 0.1 else 'CANNOT ANSWER'; print(f'   {label:11} {name:28} {med(t[k]):+.4f} ms [{lo:+.4f}, {hi:+.4f}]  {v}')
        x = [a - b for a, b in zip(t['tw'], t['hant'])]; lo, hi = span(x); print(f'   {"":11} {"zh-TW above zh-Hant-TW":28} {med(x):+.4f} ms [{lo:+.4f}, {hi:+.4f}]  for information: what the short name costs')
