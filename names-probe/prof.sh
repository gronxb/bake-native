#!/usr/bin/env bash
# prof.sh <folder with the trees `par` and `head`> <this folder>
set -eu
V=$1 HERE=$2 L=$1/logs; mkdir -p "$L"
export CARGO_PROFILE_RELEASE_DEBUG=2 CARGO_PROFILE_RELEASE_STRIP=false
for s in par head; do (
  cp "$HERE/rv_ir.rs" "$V/$s/native/rust/crates/bake-core/tests/"; cd "$V/$s"
  CARGO_TARGET_DIR="$V/t-$s" cargo test --locked --manifest-path native/rust/Cargo.toml --profile release -p bake-core --features url-ffi --no-run --test rv_ir > "$L/b-$s" 2>&1 || tail -40 "$L/b-$s"
  cp "$(find "$V/t-$s/release" -name 'rv_ir-*' -type f -perm -u+x | head -1)" "$V/bin-$s" ) & done; wait
for c in fixed-for-10 fixed-for-5000 allten-5000 fixed-none-5000 text-none-5000 text-none-10; do for s in par head; do for n in 20 60; do
  while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done
  RV_N=$n RV_STYLE=$c valgrind --tool=callgrind --callgrind-out-file="$L/$s-$c-$n" "$V/bin-$s" --exact rv_ir --test-threads 1 --nocapture > "$L/$s-$c-$n.txt" 2>&1 &
done; done; done; wait
for c in fixed-for-5000 fixed-for-10 allten-5000 text-none-5000 text-none-10 fixed-none-5000; do for s in head par; do python3 -I "$HERE/lines.py" "$L/$s-$c-20" "$L/$s-$c-60" 40 "$s $c"; done; done
echo DONE
