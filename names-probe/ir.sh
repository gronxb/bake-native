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
echo "profile $(echo release): $(sed -n "/^.profile.release.$/,/^$/p" "$V/head/native/rust/Cargo.toml" | tr "\n" " ")"; sha256sum "$V"/bin-par* "$V"/bin-head*; for p in "$V"/bin-par*; do h=${p/bin-par/bin-head}; [ -s "$p" ] && [ -s "$h" ] && ! cmp -s "$p" "$h" || { echo "::error::$p and $h are one program, or one is missing"; exit 1; }; done
one() { # tree, profile, name of the style, style, commits, round
  local o="$L/cg-$1-$2-$3-$5-$6"
  local only=""; case $4 in gone-*|loose-*|focus-*) only="--collect-atstart=no --toggle-collect=rv_remove_part --toggle-collect=rv_blur_part";; esac
  RV_N=$5 RV_STYLE=$4 valgrind --tool=callgrind $only --callgrind-out-file="$o.out" "$V/bin-$1-$2" --exact rv_ir --test-threads 1 --nocapture > "$o.txt" 2>&1 || { tail -20 "$o.txt"; return 1; }
  callgrind_annotate --auto=no --threshold=100 --show-percs=no "$o.out" > "$o.fn"
  echo "$1 $2 $3 n=$5 round $6: $(grep -o 'Collected.*' "$o.txt") $(grep -o 'CALLS .*' "$o.txt") $(grep -o 'focus calls .*' "$o.txt") $(grep -o 'boxes visited .*' "$o.txt") $(grep -o 'WALK .*' "$o.txt")"
}
for p in release; do
  cases="fixed-none-10 empty-none line-stay line-own line-same line-new line-open line-opennew line-keep line-keepnew $(for h in ${HIDDEN_ROWS-inside born}; do for w in words class style; do for r in 10 1000 5000; do echo $h-$w-$r; done; done; done)"; [ -z "${ONLY:-}" ] || cases=$ONLY; big="gone-none-100 gone-wrap-10 gone-wrap-100 gone-wrap-1000 loose-wrap-10 loose-wrap-100 loose-wrap-1000"; table=""
  labelled="still-none still-wrap own-wrap"; [ -z "${ONLY:-}" ] || { big="" labelled=""; }; export RUST_MIN_STACK=268435456
  # Counts do not depend on the load, so as many run at once as there are cores.
  for style in $big $table $labelled $cases; do case " $labelled ${table#text-for-10 text-for-5000 } " in *" $style "*) ns="10 30";; *) ns="50 250";; esac; case $style in empty-*) ns="1000 11000";; *struct*-5000) ns="2 4";; struct-1000|many-none|rows-*|hide-*|still-*|walk-*|own-wrap) ns="10 30";; fixed-wide-1000) ns="10 30";; fixed-wide-100) ns="50 250";; all*-5000|fixed-*) ns="100 1100";; gone*|loose*) ns="2 4";; focus-*) ns="10 30";; inside*-5000|born*-5000|shown*-5000) ns="10 30";; esac; for r in 1 2; do for n in $ns; do for s in par head; do
    while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done
    one $s $p "$style" "$style" $n $r &
  done; done; done; done; wait
  # One program differs by half a percent from run to run with 1,000 labels, so these get ten more rounds.
  [ -n "${ONLY:-}" ] || for style in still-none still-wrap; do for r in 3 4 5 6 7 8 9 10 11 12; do for n in $([ $style = rows-none ] && echo 50 250 || echo 10 30); do for s in par head; do
    while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done; one $s $p "$style" "$style" $n $r & done; done; done; done; wait
  [ -n "${ONLY:-}" ] || python3 -I - "$L" <<'PY'
import re, statistics as st, sys
for style in ("still-none", "still-wrap"):
    v = {}
    for s in ("par", "head"):
        get = lambda n, r: int(re.search(r"Collected\s*:\s*(\d+)", open(f"{sys.argv[1]}/cg-{s}-release-{style}-{n}-{r}.txt").read())[1])
        v[s] = [(get(250, r) - get(50, r)) / 200 if style == "rows-none" else (get(30, r) - get(10, r)) / 20 for r in range(1, 13)]
    m = {s: st.mean(x) for s, x in v.items()}; e = (st.variance(v["par"]) / 12 + st.variance(v["head"]) / 12) ** .5
    print(f"MANY {style}: 12 rounds, mean parent {m['par']:.0f}, change {m['head']:.0f}, {100 * (m['head'] / m['par'] - 1):+.3f}% +- {200 * e / m['par']:.3f}% (95%); median {100 * (st.median(v['head']) / st.median(v['par']) - 1):+.3f}%")
PY
  for style in $big $table $labelled $cases; do python3 -I "$HERE/ir.py" "$L" $p "$style"; done
done
# What the assertion at a freed node costs in a debug build: the change, and the change without that line. 10,001 nodes go.
if [ -d "$V/quiet" ]; then
  sed -i '/debug_assert!(!self.references.holds(node)/d' "$V/quiet/native/rust/crates/bake-core/src/doc/tree.rs"; git -C "$V/quiet" diff --stat
  cp "$HERE/rv_ir.rs" "$V/quiet/native/rust/crates/bake-core/tests/"
  for s in head quiet; do (cd "$V/$s"; CARGO_TARGET_DIR="$V/t-$s" cargo test --locked --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --no-run --test rv_ir > "$L/debug-$s.log" 2>&1) || { tail -30 "$L/debug-$s.log"; exit 1; }
    bin=$(grep -o '(.*rv_ir-[0-9a-f]*)' "$L/debug-$s.log" | tr -d '()'); cp "$([ -x "$bin" ] && echo "$bin" || echo "$V/$s/$bin")" "$V/bin-$s-debug"; done
  for style in gone-none-2500 gone-labels-2500 loose-labels-2500; do for s in head quiet; do for n in 1 2; do one $s debug $style $style $n 1 & done; done; wait; done
fi
echo DONE
