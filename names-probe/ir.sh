#!/usr/bin/env bash
# ir.sh <folder with the trees `par` and `head`> <this folder>: instructions of one commit on the parent and on the change.
set -eu
V=$1 HERE=$2 L=$1/logs; mkdir -p "$L"
export CARGO_PROFILE_UNIT_PERF_DEBUG=1 CARGO_PROFILE_RELEASE_DEBUG=1 CARGO_PROFILE_RELEASE_STRIP=false
for s in par head; do
  cp "$HERE/rv_ir.rs" "$V/$s/native/rust/crates/bake-core/tests/"
  for p in release; do
    (cd "$V/$s"; CARGO_TARGET_DIR="$V/t-$s" cargo test --locked --manifest-path native/rust/Cargo.toml --profile $p -p bake-core --features url-ffi --no-run --test rv_ir > "$L/build-$s-$p.log" 2>&1) || { tail -40 "$L/build-$s-$p.log"; exit 1; }
    bin=$(grep -o '(.*rv_ir-[0-9a-f]*)' "$L/build-$s-$p.log" | tr -d '()'); [ -x "$V/$s/$bin" ] || [ -x "$bin" ]; cp "$([ -x "$bin" ] && echo "$bin" || echo "$V/$s/$bin")" "$V/bin-$s-$p"
  done
done
one() { # tree, profile, name of the style, style, commits, round
  local o="$L/cg-$1-$2-$3-$5-$6"
  RV_N=$5 RV_STYLE=$4 valgrind --tool=callgrind --callgrind-out-file="$o.out" "$V/bin-$1-$2" --exact rv_ir --test-threads 1 --nocapture > "$o.txt" 2>&1 || { tail -20 "$o.txt"; return 1; }
  callgrind_annotate --threshold=100 --show-percs=no "$o.out" > "$o.fn"
  echo "$1 $2 $3 n=$5 round $6: $(grep -o 'Collected.*' "$o.txt") $(grep -o 'CALLS .*' "$o.txt")"
}
for p in release; do
  for style in text-none fixed-none rows-none hide-none text-other rows-other text-target fixed-target hide-target; do
    for r in 1 2; do for n in 100 600; do one par $p "$style" "$style" $n $r & one head $p "$style" "$style" $n $r & wait; done; done
    python3 -I "$HERE/ir.py" "$L" $p "$style"
  done
done
echo DONE
