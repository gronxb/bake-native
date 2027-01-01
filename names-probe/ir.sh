#!/usr/bin/env bash
# ir.sh <folder with the trees `par` and `head`> <this folder>: instructions of one commit on the parent and on the change.
set -eu
V=$1 HERE=$2 L=$1/logs; mkdir -p "$L"
export CARGO_PROFILE_UNIT_PERF_DEBUG=1 CARGO_PROFILE_RELEASE_DEBUG=1 CARGO_PROFILE_RELEASE_STRIP=false
build() { local s=$1
  cp "$HERE/rv_ir.rs" "$V/$s/native/rust/crates/bake-core/tests/"
  for p in release; do
    (cd "$V/$s"; CARGO_TARGET_DIR="$V/t-$s" cargo test --locked --manifest-path native/rust/Cargo.toml --profile $p -p bake-core --features url-ffi --no-run --test rv_ir > "$L/build-$s-$p.log" 2>&1) || { tail -40 "$L/build-$s-$p.log"; exit 1; }
    bin=$(grep -o '(.*rv_ir-[0-9a-f]*)' "$L/build-$s-$p.log" | tr -d '()'); [ -x "$V/$s/$bin" ] || [ -x "$bin" ]; cp "$([ -x "$bin" ] && echo "$bin" || echo "$V/$s/$bin")" "$V/bin-$s-$p"
  done
}
build par & q=$!; build head; wait $q
sha256sum "$V"/bin-par* "$V"/bin-head*; for p in "$V"/bin-par*; do h=${p/bin-par/bin-head}; [ -s "$p" ] && [ -s "$h" ] && ! cmp -s "$p" "$h" || { echo "::error::$p and $h are one program, or one is missing"; exit 1; }; done
one() { # tree, profile, name of the style, style, commits, round
  local o="$L/cg-$1-$2-$3-$5-$6"
  local only=""; case $4 in gone-*|loose-*) only="--collect-atstart=no --toggle-collect=rv_remove_part";; esac
  RV_N=$5 RV_STYLE=$4 valgrind --tool=callgrind $only --callgrind-out-file="$o.out" "$V/bin-$1-$2" --exact rv_ir --test-threads 1 --nocapture > "$o.txt" 2>&1 || { tail -20 "$o.txt"; return 1; }
  callgrind_annotate --threshold=100 --show-percs=no "$o.out" > "$o.fn"
  echo "$1 $2 $3 n=$5 round $6: $(grep -o 'Collected.*' "$o.txt") $(grep -o 'CALLS .*' "$o.txt")"
}
for p in release; do
  cases="fixed-for-10 fixed-for-1000 fixed-for-5000 fixed-ten-10 fixed-ten-1000 rows-label text-none fixed-none rows-none hide-none text-other rows-other text-target hide-target text-target-5000 text-other-5000 fixed-none-10 fixed-none-100 fixed-none-5000 fixed-target-10 fixed-target-100 fixed-target-1000 fixed-target-5000"
  big="gone-none-1000 gone-labels-1000 gone-press-1000 gone-labels-10 loose-none-1000 loose-labels-1000 loose-press-1000"; table="text-for-10 text-for-5000 all-10 all-5000 allten-10 allten-5000 struct-10 structword-10 struct-1000 structword-1000 hundred-10 hundred-1000"
  labelled="still-none still-labels early-labels late-none late-labels deep-none own-labels many-none many-one still-labels-1 still-labels-10 still-labels-100 own-labels-1 own-labels-10 own-labels-100 own10-labels"; export RUST_MIN_STACK=268435456
  # Counts do not depend on the load, so as many run at once as there are cores.
  for style in $big $table $labelled $cases; do case " $labelled ${table#text-for-10 text-for-5000 } " in *" $style "*) ns="10 30";; *) ns="50 250";; esac; case $style in *struct*-5000) ns="2 4";; all*-5000|fixed-*) ns="100 1100";; gone*|loose*) ns="2 4";; esac; for r in 1 2; do for n in $ns; do for s in par head; do
    while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done
    one $s $p "$style" "$style" $n $r &
  done; done; done; done; wait
  # One program differs by half a percent from run to run with 1,000 labels, so these get ten more rounds.
  for style in still-none still-labels rows-none; do for r in 3 4 5 6 7 8 9 10 11 12; do for n in $([ $style = rows-none ] && echo 50 250 || echo 10 30); do for s in par head; do
    while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done; one $s $p "$style" "$style" $n $r & done; done; done; done; wait
  python3 -I - "$L" <<'PY'
import re, statistics as st, sys
for style in ("still-none", "still-labels", "rows-none"):
    v = {}
    for s in ("par", "head"):
        get = lambda n, r: int(re.search(r"Collected\s*:\s*(\d+)", open(f"{sys.argv[1]}/cg-{s}-release-{style}-{n}-{r}.txt").read())[1])
        v[s] = [(get(250, r) - get(50, r)) / 200 if style == "rows-none" else (get(30, r) - get(10, r)) / 20 for r in range(1, 13)]
    m = {s: st.mean(x) for s, x in v.items()}; e = (st.variance(v["par"]) / 12 + st.variance(v["head"]) / 12) ** .5
    print(f"MANY {style}: 12 rounds, mean parent {m['par']:.0f}, change {m['head']:.0f}, {100 * (m['head'] / m['par'] - 1):+.3f}% +- {200 * e / m['par']:.3f}% (95%); median {100 * (st.median(v['head']) / st.median(v['par']) - 1):+.3f}%")
PY
  for style in $big $table $labelled $cases; do python3 -I "$HERE/ir.py" "$L" $p "$style"; done
done
for s in par head; do for c in own-labels-10 own10-labels-10 fixed-for-10 fixed-for-1000; do echo "== trace $s $c"; RV_N=2 RV_STYLE=$c RV_TRACE=1 "$V/bin-$s-release" --exact rv_ir --test-threads 1 --nocapture | grep '^STEP' | cut -c1-1200; done; done
# What the assertion at a freed node costs in a debug build: the change, and the change without that line. 10,001 nodes go.
if [ -d "$V/quiet" ]; then
  sed -i '/debug_assert!(!self.references.holds(node)/d' "$V/quiet/native/rust/crates/bake-core/src/doc/tree.rs"; git -C "$V/quiet" diff --stat
  cp "$HERE/rv_ir.rs" "$V/quiet/native/rust/crates/bake-core/tests/"
  for s in head quiet; do (cd "$V/$s"; CARGO_TARGET_DIR="$V/t-$s" cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --no-run --test rv_ir > "$L/debug-$s.log" 2>&1) || { tail -30 "$L/debug-$s.log"; exit 1; }
    bin=$(grep -o '(.*rv_ir-[0-9a-f]*)' "$L/debug-$s.log" | tr -d '()'); cp "$([ -x "$bin" ] && echo "$bin" || echo "$V/$s/$bin")" "$V/bin-$s-debug"; done
  for style in gone-none-2500 gone-labels-2500 loose-labels-2500; do for s in head quiet; do for n in 1 2; do one $s debug $style $style $n 1 & done; done; wait; done
fi
echo DONE
