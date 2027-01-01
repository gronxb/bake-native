#!/usr/bin/env bash
# deep.sh <work folder with the trees red, old, head> <this folder>
set -eu; V=$1 H=$2 L=$V/deep; mkdir -p "$L"; export CARGO_PROFILE_RELEASE_DEBUG=1 CARGO_PROFILE_RELEASE_STRIP=false
for s in red old head; do (cp "$H/rv_deep.rs" "$V/$s/native/rust/crates/bake-core/tests/"; cd "$V/$s/native/rust"; CARGO_TARGET_DIR="$V/r-$s" cargo test --locked --release -p bake-core --features url-ffi --no-run --test rv_deep > "$L/b-$s" 2>&1 || { tail -30 "$L/b-$s"; exit 1; }
  bin=$(grep -o '(.*rv_deep-[0-9a-f]*)' "$L/b-$s" | tr -d '()'); [ -x "$bin" ] || bin="$V/$s/native/rust/$bin"; cp "$bin" "$L/bin-$s") & done; wait
cases="10-1-color 100-1-color 1000-1-color 10-1000-color 10-1-words 100-1-words 1000-1-words 10-1000-words 100-1000-words 1000-1000-words 100-1000-come"
for c in $cases; do for n in 4 12; do for s in red old head; do while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n || true; done
  (RV_N=$n RV_CASE=$c valgrind --tool=callgrind --main-stacksize=1073741824 --callgrind-out-file=/dev/null "$L/bin-$s" --exact rv_deep --nocapture > "$L/$s-$c-$n" 2>&1 || { echo "FAIL $s $c $n"; tail -5 "$L/$s-$c-$n"; }) & done; done; done; wait
for c in $cases; do line="DEEP $c:"; for s in red old head; do a=$(grep -o 'Collected : [0-9]*' "$L/$s-$c-4" | grep -o '[0-9]*$'); b=$(grep -o 'Collected : [0-9]*' "$L/$s-$c-12" | grep -o '[0-9]*$'); line="$line $s $(( (b - a) / 8 )) ($(grep -o 'last commit.*' "$L/$s-$c-12" | grep -o '[0-9]*$') calls)"; done; echo "$line"; done
