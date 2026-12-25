# cost.py <folder> <pairs> ko-control|ko-verdict|zh|zh-spread: the table. Rules: RULES-COST.md.
import os, random, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); sys.dont_write_bytecode = True
from judge import judge
med = lambda x: (sorted(x)[len(x) // 2] + sorted(x)[(len(x) - 1) // 2]) / 2
def span(x): R = random.Random(1); b = sorted(med(R.choices(x, k=len(x))) for _ in range(4000)); return b[100], b[3899]
KO = {'first': 'first formatter and number', 'list': 'list of 100', 'later': 'each later formatter'}; START = r'first-start INTLCOST ko first \d+ list \d+ later \d+ length \d+'
def read(file, n, line, each): # {pair: {side: [groups of its lines]}}
    t, starts = {}, 0
    for l in open(file, encoding='utf8'):
        if re.fullmatch(r'\d+ ' + START + '\n', l): starts += 1
        elif m := re.fullmatch(r'(\d+) (a|b) INTLCOST ' + line + '\n', l): t.setdefault(int(m[1]), {}).setdefault(m[2], []).append(m.groups()[2:])
        else: sys.exit('unknown line: ' + l)
    if sorted(t) != list(range(1, n + 1)) or starts != 2 * n or any(sorted(p) != ['a', 'b'] or any(len(x) != each for x in p.values()) for p in t.values()): sys.exit(f'{file}: INCOMPLETE')
    return t
def korean(file, n): return {p: {v: [dict(zip(KO, (int(x) / 1e6 for x in g))) for g in s] for v, s in t.items()} for p, t in read(file, n, r'ko first (\d+) list (\d+) later (\d+) length \d+', 3).items()}
D, n, kind = sys.argv[1], int(sys.argv[2]), sys.argv[3]; quiet = '--quiet' in sys.argv
def spread(t): # Only how far the values lie apart, never the values: no result of #1137 is in it, and no limit can be read from it.
    R = random.Random(2); T, K = 200, 300; print(f'== zh-TW above ko-KR, 97667d187 alone, {len(t)} pairs, each twice: the spread only. Good control: whole range within 0.05 ms')
    def half(x): b = sorted(med(R.choices(x, k=len(x))) for _ in range(K)); return max(-b[7], b[292])
    for i, name in ((1, 'first formatter and number'), (3, 'each later formatter')):
        turn = {k: [(int(g[i + 1]) - int(g[i])) / 1e6 for p in t.values() for s in p.values() for g in s if g[0] == k] for k in '12'} # both turns apart: which language is first must not count as spread
        turn = {k: [v - med(x) for v in x] for k, x in turn.items()}; wide = lambda q: med([abs(v) for x in q.values() for v in x])
        more = sorted(wide({k: R.choices(x, k=len(x)) for k, x in turn.items()}) for _ in range(2000))[1949] / (wide(turn) or 1e-9); print(f'   {name}: half of the differences lie within +-{wide(turn):.4f} ms of their middle, with the 95 % range at most +-{wide(turn) * more:.4f} ms')
        for label, by in (('as measured', 1), ('upper end', more)):
            out = []; need = None
            for m in (40, 80, 160, 320, 640, 1280, 2560):
                side = lambda: by * (R.choice(turn['1']) + R.choice(turn['2'])) / 2
                good = sum(half([side() - side() for _ in range(m)]) <= 0.05 for _ in range(T)) * 100 // T; out.append(f'{m}: {good}')
                if good >= 85 and not need: need = m
                if good >= 99: break
            print(f'      {label:12} good controls of 100 at so many pairs: {", ".join(out)}; 85 or more from {need or "more than 2560"} pairs on')
if kind.startswith('zh'):
    t = read(f'{D}/{kind}.txt', n, r'tw-([12]) ko (\d+) zh (\d+) later ko (\d+) zh (\d+)', 2); NAMES = {'first formatter and number': 1, 'each later formatter': 3}
    if any(sorted(g[0] for g in s) != ['1', '2'] for p in t.values() for s in p.values()): sys.exit('zh-TW: INCOMPLETE')
    def judged(keep): # zh-spread has no verdict, so nothing in it can differ: with a marked pair it prints both, and the larger number of pairs counts
        kept = {p: x for p, x in t.items() if keep(p)}; answer, lines = {}, []
        for name, i in NAMES.items() if kind == 'zh' else ():
            side = {v: [sum(int(g[i + 1]) - int(g[i]) for g in kept[p][v]) / 2e6 for p in sorted(kept)] for v in 'ab'}; c = [b - a for a, b in zip(side['a'], side['b'])]; x = [(a + b) / 2 for a, b in zip(side['a'], side['b'])]
            (least, most), (lo, hi) = span(c), span(x); good = max(-least, most) <= 0.05; v = answer[name] = 'CANNOT ANSWER (control)' if not good else 'within' if hi <= 0.1 else 'OVER' if lo > 0.1 else 'CANNOT ANSWER'
            lines.append(f'   {name:28} {med(x):+.4f} ms [{lo:+.4f}, {hi:+.4f}]  {v}; its two halves {med(c):+.4f} ms [{least:+.4f}, {most:+.4f}]')
        return {'answer': answer, 'lines': lines, 'kept': kept}
    a, b, said, marked = judge(D, kind, n, judged); print(said)
    for x in (a, b)[:1 + marked]:
        if kind == 'zh-spread': spread(x['kept']); continue
        print(f'== zh-TW above ko-KR in the same process, the merge, {len(x["kept"])} pairs, each twice; limit +0.1 ms, control within 0.05 ms'); print('\n'.join(x['lines']))
    sys.exit()
FIRST = ('first', 'list') # They hold the first number of a process: also within at +0.5 ms, and their control also good with the whole range within 0.25 ms and the middle within 0.125 ms.
percent = lambda p: [(b / a - 1) * 100 for a, b in p]; ms = lambda p: [b - a for a, b in p]
def sides(t, keep): return {key: [tuple(med([x[key] for x in t[p][v]]) for v in 'ab') for p in sorted(t) if keep(p)] for key in KO}
def good(key, c): return max(map(abs, span(percent(c)))) <= 3 and abs(med(percent(c))) <= 1.5 or key in FIRST and max(map(abs, span(ms(c)))) <= 0.25 and abs(med(ms(c))) <= 0.125
base = korean(f'{D}/ko-control.txt', n)
def control(keep): c = sides(base, keep); return {'pairs': c, 'answer': {key: 'control good' if good(key, c[key]) else 'CONTROL NOT GOOD' for key in KO}}
a, b, said, marked = judge(D, 'ko-control', n, control); steady = {key: a['answer'][key] == b['answer'][key] == 'control good' for key in KO}
if quiet: sys.exit()
print(said)
if kind == 'ko-verdict':
    run = korean(f'{D}/ko-verdict.txt', n)
    def answer(key, p):
        (lo, hi), (least, most) = span(percent(p)), span(ms(p))
        return 'CANNOT ANSWER (control)' if not steady[key] else 'within' if hi <= 3 or key in FIRST and most <= 0.5 else 'OVER' if lo > 3 and (key not in FIRST or least > 0.5) else 'CANNOT ANSWER'
    def verdict(keep): p = sides(run, keep); return {'pairs': p, 'answer': {key: answer(key, p[key]) for key in KO}}
    a, b, said, marked = judge(D, kind, n, verdict); print(said)
for r in (a, b)[:1 + marked]:
    print(f'== ko-KR, 97667d187 against {"itself" if kind == "ko-control" else "the merge with #1137"}, {len(r["pairs"]["first"])} pairs')
    for key, name in KO.items():
        pairs = r['pairs'][key]; x, y = percent(pairs), ms(pairs); (lo, hi), (least, most) = span(x), span(y); v = r['answer'][key]
        print(f'   {name:28} {med([p[0] for p in pairs]):.4f} -> {med([p[1] for p in pairs]):.4f} ms, {med(y):+.4f} ms [{least:+.4f}, {most:+.4f}], {med(x):+.1f} % [{lo:+.1f}, {hi:+.1f}]  {v}')
        if key == 'later' and v.startswith('CANNOT ANSWER'): print('      the time cannot answer, so the counts decide: ' + open(f'{D}/counts.txt', encoding='utf8').read().strip().splitlines()[-1])
