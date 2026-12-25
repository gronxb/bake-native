# chance.py <run4/ad/a-verdict.txt> <pr2/warm/lines.txt>: how likely 160 pairs give a good control, from the spread of runs of #667. Both sides are taken equal.
import collections, random, re, sys
med = lambda x: (sorted(x)[len(x) // 2] + sorted(x)[(len(x) - 1) // 2]) / 2
part = int(sys.argv[3]); R = random.Random(7 + part); T, K = 120, 300
def span(x): b = sorted(med(R.choices(x, k=len(x))) for _ in range(K)); return b[int(K * .025)], b[int(K * .975) - 1]
first = collections.defaultdict(list); lists = collections.defaultdict(list) # 97667d187's side of (a), wall time in ms, in the order they ran
for l in open(sys.argv[1]):
    if m := re.match(r'(\d+) new INTLFIRST (.*?): first number (\d+) ns, each after it \d+ ns, list of 100 (\d+) ns', l): first[m[2]].append(int(m[3]) / 1e6); lists[m[2]].append(int(m[4]) / 1e6)
warm = collections.defaultdict(list) # first use of a formatter in a warm process, median of 200
for l in open(sys.argv[2]):
    if m := re.match(r'\d+ b INTLBENCH (.*?): format .*? first use of a formatter (\d+) ns', l): warm[m[1]].append(int(m[2]) / 1e6)
def near(x, k): i = R.randrange(len(x) - 2 * k + 1) // k * k; y = x[i:i + 2 * k]; R.shuffle(y); return y # processes that ran one after another
def ko(x, n, ms):
    good = 0; h = []
    for _ in range(T):
        p = [(med(y[:3]), med(y[3:])) for y in (near(x, 3) for _ in range(n))]; q = [(b / a - 1) * 100 for a, b in p]; d = [b - a for a, b in p]; (lo, hi), (l, u) = span(q), span(d)
        h.append((hi - lo) / 2); good += (max(-lo, hi) <= 3 or ms and max(-l, u) <= 0.25) and abs(med(q)) <= 1.5
    return good / T * 100, med(h)
def zh(x, n):
    good = 0; h = []
    for _ in range(T):
        half = lambda: sum(b - a for a, b in (R.sample(near(x, 3), 2) for _ in range(2))) / 2
        lo, hi = span([half() - half() for _ in range(n)]); h.append((hi - lo) / 2); good += max(-lo, hi) <= 0.05
    return good / T * 100, med(h)
job = [lambda n: ('ko, first number, as `decimal` in (a)', ko(first['decimal'], n, True), '%'), lambda n: ('ko, list of 100, as `decimal` in (a)', ko(lists['decimal'], n, True), '%'), lambda n: ('ko, each later, as `KRW` in the warm run', ko(warm['KRW'], n, False), '%'),
       lambda n: ('zh, first, two independent first numbers of (a)', zh(first['decimal'], n), 'ms'), lambda n: ('zh, each later, as `KRW` in the warm run', zh(warm['KRW'], n), 'ms')][part]
for n in (160, 640) + ((1600,) if part < 2 else ()):
    name, (c, h), u = job(n); print(f'{name}: {n} pairs, half width {h:.3f} {u}, control good in {c:.0f} of 100 runs', flush=True)
