#!/usr/bin/env bash
# cols.sh <folder with a tree for each name> <this folder> <name>...: instructions, calls, names and allocations of one change, one column for each tree.
set -eu; V=$1 H=$2; shift 2; L=$V/cols; mkdir -p "$L"; export RUST_MIN_STACK=268435456
# The shipped profile strips the names of the functions, and callgrind starts its counter at a name. The code is the same.
export CARGO_PROFILE_RELEASE_STRIP=false CARGO_PROFILE_RELEASE_DEBUG=1
for t in "$@"; do cp "$H/rv_ir.rs" "$V/$t/native/rust/crates/bake-core/tests/"; (cd "$V/$t"; CARGO_TARGET_DIR="$V/t-$t" cargo test --locked --manifest-path native/rust/Cargo.toml --release -p bake-core --features url-ffi --no-run --test rv_ir > "$L/build-$t.log" 2>&1) || { tail -40 "$L/build-$t.log"; exit 1; }
  b=$(grep -o '(.*rv_ir-[0-9a-f]*)' "$L/build-$t.log" | tr -d '()'); cp "$([ -x "$b" ] && echo "$b" || echo "$V/$t/$b")" "$L/bin-$t"; rm "$V/$t/native/rust/crates/bake-core/tests/rv_ir.rs"; [ "$(nm "$L/bin-$t" | grep -c ' rv_remove_part$')" = 1 ] || { echo "::error::$t has no function rv_remove_part, so the gone rows would count nothing"; exit 1; }; echo "COLUMN $t is $(git -C "$V/$t" rev-parse HEAD) $(git -C "$V/$t" status --short | wc -l) changes, $(sha256sum < "$L/bin-$t")"; done
[ "$(sha256sum "$L"/bin-* | cut -d' ' -f1 | sort -u | wc -l)" = $# ]
[ -n "${NO_BYTES:-}" ] || for r in by-1 by-2 by-10 by-1000 by-10000 labels-1 labels-1000 labels-10000; do for t in "$@"; do echo "$t $(RV_N=1 RV_STYLE=bytes-$r "$L/bin-$t" --exact rv_ir --test-threads 1 --nocapture | grep -o "BYTES .*")"; done; done
for c in $ROWS; do case $c in gone*-10000) ns="1 2";; gone*) ns="2 4";; *wide-1000|swap*) ns="10 30";; *wide-100) ns="50 250";; *) ns="100 1100";; esac; for n in $ns; do for r in 1 2; do for t in "$@"; do
  while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done
  only=""; case $c in gone*) only="--collect-atstart=no --toggle-collect=rv_remove_part";; esac
  (RV_N=$n RV_STYLE=$c valgrind --tool=callgrind $only --callgrind-out-file=/dev/null "$L/bin-$t" --exact rv_ir --test-threads 1 --nocapture > "$L/$c.$t.$n.$r" 2>&1 || { tail -20 "$L/$c.$t.$n.$r"; exit 1; }) &
done; done; done; done; wait
python3 -I - "$L" "$ROWS" "$@" <<'PY'
import glob, re, sys
L, rows, *trees = sys.argv[1:]; bad = 0
def one(c, t, n, r):
    s = open(f"{L}/{c}.{t}.{n}.{r}").read(); m = re.search(r"CALLS (\d+) names (\d+) allocations median (\d+) max (\d+)", s)
    got = [int(re.search(r"Collected\s*:\s*(\d+)", s)[1]), *map(int, m.groups())]
    if got[0] == 0: sys.exit(f"::error::EMPTY MEASUREMENT: {c} {t}, {n} changes, run {r}: 0 instructions counted and {got[1]} calls. This is no result")
    return got
per = {}
for c in rows.split():
    lo, hi = sorted({int(f.rsplit(".", 2)[1]) for f in glob.glob(f"{L}/{c}.{trees[0]}.*.1")}); v = {}
    for t in trees:
        a = [[(y - x) / (hi - lo) for x, y in zip(one(c, t, lo, r)[:3], one(c, t, hi, r)[:3])] for r in (1, 2)]; v[t] = a[0][0]; per[c, t] = [x[0] for x in a]
        if min(per[c, t]) <= 0: sys.exit(f"::error::EMPTY MEASUREMENT: {c} {t}: {per[c, t]} instructions for one change")
        print(f"COL {c:16} {t:6} instructions {a[0][0]:12.0f} (again {a[1][0]:12.0f}) calls {a[0][1]:7.1f} names {a[0][2]:7.1f} allocations median {one(c, t, hi, 1)[3]} max {one(c, t, hi, 1)[4]}")
    print(f"COL {c:16} " + ", ".join(f"new against {t} {100 * (v['new'] / v[t] - 1):+.2f}%" for t in trees if t != "new") + f", wip21 against wip20 {100 * (v['wip21'] / v['wip20'] - 1):+.2f}%")
for kind in ("none", "shared", "asked"):
    if (f"gone-{kind}-1000", "new") not in per or (f"gone-{kind}-10000", "new") not in per: continue
    for t in trees:
        for r in (0, 1):
            a, b = per[f"gone-{kind}-1000", t][r] / 1000, per[f"gone-{kind}-10000", t][r] / 10000
            print(f"GROWTH gone-{kind} {t:6} run {r + 1}: {a:8.1f} instructions for each row at 1,000, {b:8.1f} at 10,000, {b / a:.3f} times")
PY
