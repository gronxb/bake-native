#!/usr/bin/env bash
# prof.sh <work folder with the trees par, red, head> <folder with rv_deep.rs>: which functions take the instructions at depth 1,000
set -eu; V=$1 H=$2 L=$V/prof; mkdir -p "$L"; export CARGO_PROFILE_RELEASE_DEBUG=1 CARGO_PROFILE_RELEASE_STRIP=false
for s in red head; do (cp "$H/rv_deep.rs" "$V/$s/native/rust/crates/bake-core/tests/"; cd "$V/$s/native/rust"; CARGO_TARGET_DIR="$V/r-$s" cargo test --locked --release -p bake-core --features url-ffi --no-run --test rv_deep > "$L/b-$s" 2>&1 || { tail -30 "$L/b-$s"; exit 1; }
  bin=$(grep -o '(.*rv_deep-[0-9a-f]*)' "$L/b-$s" | tr -d '()'); [ -x "$bin" ] || bin="$V/$s/native/rust/$bin"; cp "$bin" "$L/bin-$s") & done; wait
for s in red head; do for n in 4 12; do (RV_N=$n RV_CASE=1000-1-color valgrind --tool=callgrind --main-stacksize=1073741824 --callgrind-out-file="$L/out-$s-$n" "$L/bin-$s" --exact rv_deep --nocapture > "$L/log-$s-$n" 2>&1) & done; done; wait
python3 "$H/self_costs.py" "$L" red head
