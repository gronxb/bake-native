#!/usr/bin/env bash
# asan.sh <folder with `par` and `head`> <this folder>: pages 400 to 499 and then all of g3 with ASan on both commits. Any read of freed memory is red.
set -u; V=${1:?} H=${2:?} S=$1/asan; mkdir -p "$S"; export RUST_BACKTRACE=1 T=x86_64-unknown-linux-gnu RUSTFLAGS=-Zsanitizer=address ASAN_OPTIONS=detect_leaks=0 RUST_MIN_STACK=268435456 bad=0
node "$H/gen3.mjs" 1600 20271313 "$S/g3.json"; node -e 'const fs=require("fs"),g=JSON.parse(fs.readFileSync(process.argv[1]));g.pages=g.pages.slice(400,500);fs.writeFileSync(process.argv[2],JSON.stringify(g))' "$S/g3.json" "$S/p400.json"
for t in par head; do cp "$H/rv_pages.rs" "$V/$t/native/rust/crates/bake-core/tests/"; done
one() { rc=0; (cd "$V/$1/native/rust"; CARGO_TARGET_DIR="$V/asan-$1" RV_IN="$S/$2.json" RV_OUT="$S/$1-$2.jsonl" cargo +nightly test --target $T --locked -p bake-core --features url-ffi --test rv_pages > "$S/$1-$2.txt" 2>&1) || rc=$?; echo $rc > "$S/$1-$2.exit"; }
for s in p400 g3; do one par $s & one head $s & wait
  for t in par head; do rc=$(cat "$S/$t-$s.exit"); echo "== $s on $t with ASan: exit $rc, pages $(wc -l < "$S/$t-$s.jsonl")"; [ "$rc" = 0 ] || { bad=1; grep -a '^error' -A8 "$S/$t-$s.txt" | head -30; grep -a 'ERROR: Addr' -A60 "$S/$t-$s.txt" | grep -a 'ERROR\|freed by\|READ\|WRITE\|rv_pages\|bake_core' | cut -c1-240 | head -40; }; done; done; exit $bad
