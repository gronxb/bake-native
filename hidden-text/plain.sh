#!/usr/bin/env bash
# plain.sh <work folder with the trees `par` and `head`> <folder of the probes>: each page that differs against the same page without @container
set -u
V=$1 HERE=$2 L=$1/logs; mkdir -p "$L"
for s in par head; do (
  T="$V/$s/native/rust/crates/bake-core/tests/rv_text.rs"; cp "$HERE/rv_text.rs" "$T"; python3 "$HERE/../plain_patch.py" "$T"
  sed -i 's/std::env::var("RV_PLAIN")/std::env::var("RV_PLAIN").and_then(|p| Ok(std::fs::read_to_string(p).unwrap()))/' "$T"
  cd "$V/$s"; export CARGO_TARGET_DIR="$V/t-$s" RV_PLAIN="$HERE/../plain.tsv" RV_SEEDS=3000 RV_SECS=900
  C="cargo test --locked --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi --test rv_text"
  $C rv_random -- --nocapture > "$L/r-$s" 2>&1; echo "$s exit $?"; grep '^error' -A9 "$L/r-$s" | head -30
  $C rv_after -- --nocapture 2>/dev/null | grep -o "AFTER.*" | sed "s/^/$s /") & done; wait
for s in par head; do echo "== $s"; grep -o 'PLAIN .*' "$L/r-$s" | awk '{print $4}' | sort | uniq -c; done
echo "plain pages that differ between the sides: $(diff <(grep -o 'PLAIN .*' "$L/r-par" | awk '{print $2,$3}') <(grep -o 'PLAIN .*' "$L/r-head" | awk '{print $2,$3}') | grep -c '^<')"
grep -o 'PLAIN .*' "$L/r-head" | awk '$4 != 0' | sed 's/^/HEAD /' | head -30
grep -o 'PLAIN .*' "$L/r-par" | awk '$4 == 0 {print "BASE RIGHT", $2}'
