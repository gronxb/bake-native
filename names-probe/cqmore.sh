#!/usr/bin/env bash
# cqmore.sh <folder with par, head and fix> <this folder>: 32,000 pages with containers, and the ten known ones, on main, here, and here with the experiment.
set -u; V=$1 H=$2 L=$1/cq; mkdir -p "$L"; export CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 RV_ASK=1 RV_MODE=file V
(cd "$V/fix" && python3 -I "$H/cqfix.py" native/rust/crates/bake-core/src/doc/restyle.rs && git diff) || exit 1
for v in head par fix; do cp "$H/rv_seq.rs" "$V/$v/native/rust/crates/bake-core/tests/"; (cd "$V/$v/native/rust"; CARGO_TARGET_DIR="$V/q-$v" CARGO_BUILD_BUILD_DIR="$V/q-$v" cargo test --locked --profile unit-perf -p bake-core --features url-ffi --no-run --test rv_seq > "$L/b-$v.txt" 2>&1 || { grep -E "^error" -A12 "$L/b-$v.txt"; exit 1; }) || exit 1
  cp "$(find "$V/q-$v" -type f -perm -u+x -name "rv_seq-*" ! -name '*.d' | head -1)" "$V/seq-$v" || exit 1; done
one() { RV_FROM=$2 RV_SEEDS=500 RV_OUT=$3 timeout 900 "$V/seq-$1" --exact rv_seq > "$3.log" 2>&1 || { echo "FAILED $*"; tail -5 "$3.log"; }; }; export -f one
for v in head par fix; do for s in $(seq 0 500 19500) $(seq 900000 500 909500) 912500 918500 923500 947000; do echo "$v $s $L/c-$v-$s"; done; done | xargs -P 4 -L 1 bash -c 'one "$@"' _
python3 - "$L" "$H/cq-seeds.txt" <<'P'
import glob, sys
load = lambda v: {l.split('|')[0]: l.rstrip('\n') for f in glob.glob(f'{sys.argv[1]}/c-{v}-*') if not f.endswith('.log') for l in open(f)}
T = {v: load(v) for v in ('head', 'par', 'fix')}; known = open(sys.argv[2]).read().split()
def marks(t): return {(p.rsplit(':', 1)[0], k) for p in t.split() for k in (1, 2, 4, 8, 16, 32) if int(p.rsplit(':', 1)[1]) & k}
def bad(v): return {(s, at, w) for s, l in T[v].items() for at, c in enumerate(l.split('|')[1:]) for w in (marks(c.split(',', 5)[5]) if c.count(',') >= 5 else [('panic', 1)])}
B = {v: bad(v) for v in T}
print('PAGES', {v: len(t) for v, t in T.items()}, 'WRONG', {v: len(b) for v, b in B.items()})
import os
for a in ('head', 'fix'):
    n = B[a] - B['par']; pages = sorted({r[0] for r in n}); more = [p for p in pages if p not in known]
    print(f'{a}: right on main and wrong here {len(n)} on {len(pages)} pages; not among the known pages: {sum(r[0] in more for r in n)} on', more)
    d = f'{sys.argv[1]}/{a}'; os.makedirs(d, exist_ok=True)
    for p in more:
        for side, v in (('head', a), ('parent', 'par')): open(f'{d}/seeds-{side}-{p}.txt', 'w').write(T[v][p] + '\n')
P
unset RV_MODE
for a in head fix; do echo "===== $a against main"; node "$H/mini.mjs" "$L/$a" "$V/seq-$a" "$V/seq-par" 20 | grep "SMALL\|does not"; [ -s "$L/$a/small.txt" ] || continue
  split -l 1 "$L/$a/small.txt" "$L/$a/one-"; for f in "$L/$a/one-"??; do for v in $a par; do echo "### $a, on $v $(cut -c1-7 "$f")"; RV_MODE=list RV_IN=$f "$V/seq-$v" --exact rv_seq --nocapture 2>&1 | grep -v "^running\|^$\|test result" | cut -c1-900 | head -60; done; done; done
echo DONE
