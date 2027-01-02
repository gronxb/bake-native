#!/usr/bin/env bash
# two.sh <folder with `par` and `head`> <this folder>: `.on .b::before { content: none }` on one text, and page 452 of the set g3 alone, on both commits.
set -u; V=${1:?} H=${2:?} S=$1/two; mkdir -p "$S"; export RUST_BACKTRACE=full; T=x86_64-unknown-linux-gnu
export ASAN_SYMBOLIZER_PATH=$(ls /usr/bin/llvm-symbolizer* /usr/lib/llvm-*/bin/llvm-symbolizer 2>/dev/null | head -1); echo "symbolizer: $ASAN_SYMBOLIZER_PATH"
node "$H/gen3.mjs" 1600 20271313 "$S/g3.json"; sha256sum "$S/g3.json"
node -e 'const fs=require("fs"),g=JSON.parse(fs.readFileSync(process.argv[1]));const all=g.pages;g.pages=[all[452]];fs.writeFileSync(process.argv[2],JSON.stringify(g));g.pages=all.slice(400,500);fs.writeFileSync(process.argv[3],JSON.stringify(g));console.log(JSON.stringify(all[452]))' "$S/g3.json" "$S/p452.json" "$S/p400.json"
for t in par head; do cp "$H/rv_on.rs" "$H/rv_pages.rs" "$V/$t/native/rust/crates/bake-core/tests/"; done
c() { (cd "$V/$1/native/rust"; shift; "$@"); }
for t in par head; do (c $t cargo test --locked -p bake-core --features url-ffi --test rv_on --test rv_pages --no-run > "$S/b-$t.txt" 2>&1; echo $? > "$S/b-$t.exit"; RUSTFLAGS=-Zsanitizer=address CARGO_TARGET_DIR="$V/asan-$t" c $t cargo +nightly test --target $T --locked -p bake-core --features url-ffi --test rv_pages --no-run > "$S/a-$t.txt" 2>&1; echo $? > "$S/a-$t.exit") & done; wait
for f in b-par b-head a-par a-head; do [ "$(cat "$S/$f.exit")" = 0 ] || { echo "::error::no program $f"; tail -40 "$S/$f.txt"; exit 1; }; done
for t in par head; do echo "######## $t: one text with .on .b::before { content: none }. Chromium: \"w\" with on, \"Bw\" without"; c $t cargo test --locked -p bake-core --features url-ffi --test rv_on -- --nocapture 2>&1 | grep -a 'ON sheet\|panicked\|^error\|^test result'; done
for s in p452 p400 g3; do for t in par head; do for st in 2097152 268435456; do rc=0; RUST_MIN_STACK=$st RV_IN="$S/$s.json" RV_OUT="$S/$t-$s-$st.jsonl" c $t timeout 1200 cargo test --locked -p bake-core --features url-ffi --test rv_pages -- --nocapture > "$S/$t-$s-$st.txt" 2>&1 || rc=$?
  echo "== $s on $t, stack $st: exit $rc, pages $(wc -l < "$S/$t-$s-$st.jsonl")"; [ $rc = 0 ] || tail -40 "$S/$t-$s-$st.txt" | cut -c1-300; done; done
  [ $s = g3 ] || for t in par head; do rc=0; ASAN_OPTIONS=detect_leaks=0 RUSTFLAGS=-Zsanitizer=address CARGO_TARGET_DIR="$V/asan-$t" RUST_MIN_STACK=268435456 RV_IN="$S/$s.json" RV_OUT="$S/$t-$s-asan.jsonl" c $t timeout 1200 cargo +nightly test --target $T --locked -p bake-core --features url-ffi --test rv_pages -- --nocapture > "$S/$t-$s-asan.txt" 2>&1 || rc=$?
  echo "== $s on $t with ASan: exit $rc, pages $(wc -l < "$S/$t-$s-asan.jsonl")"; [ $rc = 0 ] || grep -a 'ERROR: Addr' -A70 "$S/$t-$s-asan.txt" | grep -av 'core::ops\|std::panic\|test::\|libc' | cut -c1-260; done; done
echo DONE
