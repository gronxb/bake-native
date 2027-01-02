#!/usr/bin/env bash
# cq.sh <folder with par and head> <this folder>: the pages with a container query that are right on main and wrong here, made small; and the same pages without one.
set -u; V=$1 H=$2 L=$1/cq; mkdir -p "$L"; export CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0
for v in head par; do cp "$H/rv_seq.rs" "$V/$v/native/rust/crates/bake-core/tests/"; (cd "$V/$v/native/rust"; CARGO_TARGET_DIR="$V/q-$v" CARGO_BUILD_BUILD_DIR="$V/q-$v" cargo test --locked --profile unit-perf -p bake-core --features url-ffi --no-run --test rv_seq > "$L/b-$v.txt" 2>&1 || { grep -E "^error" -A12 "$L/b-$v.txt"; exit 1; }) || exit 1
  cp "$(find "$V/q-$v" -type f -perm -u+x -name "rv_seq-*" ! -name '*.d' | head -1)" "$V/seq-$v" || exit 1; done
export RV_ASK=1; one() { RV_MODE=file RV_FROM=$2 RV_SEEDS=$3 RV_OUT=$4 timeout 900 "$V/seq-$1" --exact rv_seq > "$4.log" 2>&1 || { echo "FAILED $*"; tail -5 "$4.log"; }; }; export -f one; export V
while read -r s; do one head $s 1 "$L/seeds-head-$s.txt"; one par $s 1 "$L/seeds-parent-$s.txt"; rm "$L/seeds-head-$s.txt.log" "$L/seeds-parent-$s.txt.log"; done < "$H/cq-seeds.txt"
node "$H/mini.mjs" "$L" "$V/seq-head" "$V/seq-par" 60; cat "$L/small.txt"
for v in head par; do echo "===== $v"; split -l 1 "$L/small.txt" "$L/one-$v-"; for f in "$L/one-$v-"??; do echo "### $v $(cut -c1-7 "$f")"; RV_NEW=1 RV_TREE=1 RV_MODE=list RV_IN=$f "$V/seq-$v" --exact rv_seq --nocapture 2>&1 | grep -v "^running\|^$\|test result" | cut -c1-900 | head -75; done; done
echo "== the same pages and 32,000 in all, without containers"; export RV_NOC=1
for v in head par; do for s in $(seq 0 500 19500) $(seq 900000 500 919500); do echo "$v $s 500 $L/noc-$v-$s"; done; done | xargs -P 4 -L 1 bash -c 'one "$@"' _
python3 - "$L" <<'P'
import glob, sys
load = lambda v: {l.split('|')[0]: l.rstrip('\n') for f in glob.glob(f'{sys.argv[1]}/noc-{v}-*') if not f.endswith('.log') for l in open(f)}
a, b = load('head'), load('par'); rw = wr = odd = 0; where = []
def marks(t): return {(p.rsplit(':', 1)[0], k) for p in t.split() for k in (1, 2, 4, 8, 16, 32) if int(p.rsplit(':', 1)[1]) & k}
for s in a:
    for at, (x, y) in enumerate(zip(a[s].split('|')[1:], b[s].split('|')[1:])):
        x, y = x.split(',', 5), y.split(',', 5)
        if min(len(x), len(y)) < 6: odd += 1; continue
        n = marks(x[5]) - marks(y[5]); rw += len(n); wr += len(marks(y[5]) - marks(x[5])); where += [(s, at, w) for w in n]
print('WITHOUT CONTAINERS pages', len(a), len(b), 'right on main, wrong here', rw, 'wrong on main, right here', wr, 'without an answer', odd, where[:30])
P
echo DONE
