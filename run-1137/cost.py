# cost.py <folder> <pairs> ko-control|ko-verdict|zh|zh-spread: the table. Rules: RULES-COST.md.
import random, re, sys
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
def beside(part): # the line of beside.mjs for this part; after an alarm nobody sees a number before Audit's decision is in <part>-audit.txt
    line = open(f'{D}/{part}-beside.txt', encoding='utf8').read().strip()
    if line.startswith('nothing of ours was seen beside it'): return line, True
    try: return line + '\n   Audit: ' + open(f'{D}/{part}-audit.txt', encoding='utf8').read().strip(), True
    except FileNotFoundError: return line, False
def spread(t): # Only how far the values lie apart, never the values: no result of #1137 is in it, and no limit can be read from it.
    R = random.Random(2); T, K = 200, 300; print(f'== zh-TW above ko-KR, 97667d187 alone, {n} pairs, each twice: the spread only. Good control: whole range within 0.05 ms')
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
for part in ['ko-control'] * (kind == 'ko-verdict') + [kind]:
    line, open_ = beside(part)
    if not open_: print(line + '\nNO TABLE: this line goes to the coordinator first'); sys.exit(3)
if not quiet: print(line)
if kind.startswith('zh'):
    t = read(f'{D}/{kind}.txt', n, r'tw-([12]) ko (\d+) zh (\d+) later ko (\d+) zh (\d+)', 2)
    if any(sorted(g[0] for g in s) != ['1', '2'] for p in t.values() for s in p.values()): sys.exit('zh-TW: INCOMPLETE')
    if kind == 'zh-spread': spread(t); sys.exit()
    print(f'== zh-TW above ko-KR in the same process, the merge, {n} pairs, each twice; limit +0.1 ms, control within 0.05 ms')
    for i, name in ((1, 'first formatter and number'), (3, 'each later formatter')):
        side = {v: [sum(int(g[i + 1]) - int(g[i]) for g in t[p][v]) / 2e6 for p in sorted(t)] for v in 'ab'}; c = [b - a for a, b in zip(side['a'], side['b'])]; x = [(a + b) / 2 for a, b in zip(side['a'], side['b'])]
        (least, most), (lo, hi) = span(c), span(x); good = max(-least, most) <= 0.05; v = 'CANNOT ANSWER (control)' if not good else 'within' if hi <= 0.1 else 'OVER' if lo > 0.1 else 'CANNOT ANSWER'
        print(f'   {name:28} {med(x):+.4f} ms [{lo:+.4f}, {hi:+.4f}]  {v}; its two halves {med(c):+.4f} ms [{least:+.4f}, {most:+.4f}]')
    sys.exit()
base = korean(f'{D}/ko-control.txt', n); run = korean(f'{D}/ko-verdict.txt', n) if kind == 'ko-verdict' else None
if quiet: sys.exit()
print(f'== ko-KR, 97667d187 against {"itself" if run is None else "the merge with #1137"}, {n} pairs')
FIRST = ('first', 'list') # They hold the first number of a process: also within at +0.5 ms, and their control also good with the whole range within 0.25 ms and the middle within 0.125 ms.
for key, name in KO.items():
    sides = lambda t: [tuple(med([x[key] for x in p[v]]) for v in ('a', 'b')) for p in t.values()]
    percent = lambda p: [(b / a - 1) * 100 for a, b in p]; ms = lambda p: [b - a for a, b in p]; pairs = sides(run or base); x, y = percent(pairs), ms(pairs); (lo, hi), (least, most) = span(x), span(y)
    c = sides(base); good = max(map(abs, span(percent(c)))) <= 3 and abs(med(percent(c))) <= 1.5 or key in FIRST and max(map(abs, span(ms(c)))) <= 0.25 and abs(med(ms(c))) <= 0.125
    v = ('control good' if good else 'CONTROL NOT GOOD') if run is None else 'CANNOT ANSWER (control)' if not good else 'within' if hi <= 3 or key in FIRST and most <= 0.5 else 'OVER' if lo > 3 and (key not in FIRST or least > 0.5) else 'CANNOT ANSWER'
    print(f'   {name:28} {med([p[0] for p in pairs]):.4f} -> {med([p[1] for p in pairs]):.4f} ms, {med(y):+.4f} ms [{least:+.4f}, {most:+.4f}], {med(x):+.1f} % [{lo:+.1f}, {hi:+.1f}]  {v}')
    if key == 'later' and v.startswith('CANNOT ANSWER'): print('      the time cannot answer, so the counts decide: ' + open(f'{D}/counts.txt', encoding='utf8').read().strip().splitlines()[-1])
