#!/usr/bin/env bash
# newpages.sh <folder with gen-par and gen-head> <this folder>: a new page of the same content on both commits, after each look of the random rounds.
set -eu; echo "seeds from ${SEEDS:-0} on"; V=$1 H=$2 O=$1/new; mkdir -p "$O"; export RUST_BACKTRACE=0
[ -x "$V/gen-head" ] || for t in par head; do (cp "$H/rv_gen.rs" "$V/$t/native/rust/crates/bake-core/tests/"; cd "$V/$t"; CARGO_TARGET_DIR="$V/t-$t" cargo test --locked --manifest-path native/rust/Cargo.toml --no-run -p bake-core --features url-ffi --test rv_gen > "$O/build-$t.txt" 2>&1 || { tail -40 "$O/build-$t.txt"; exit 1; }
  p=$(grep -o '(.*rv_gen-[0-9a-f]*)' "$O/build-$t.txt" | tr -d '()'); cp "$([ -x "$p" ] && echo "$p" || echo "$V/$t/$p")" "$V/gen-$t"); done; sha256sum "$V"/gen-*
for t in par head; do RV_GEN=class RV_NEWPAGES="$O/small-$t.tsv" "$V/gen-$t" --ignored --exact rv_four --nocapture > "$O/small-$t.log" 2>&1 || { tail -20 "$O/small-$t.log"; exit 1; }; done
for t in par head; do RV_GEN=class "$V/gen-$t" --ignored --exact rv_described --nocapture 2>&1 | grep -a '^DESCRIBED' > "$O/described-$t.txt"; done; echo "== aria-describedby on a field: main, then whether the change says the same"; cat "$O/described-par.txt"; [ "$(wc -l < "$O/described-par.txt")" = 24 ]; cmp "$O/described-par.txt" "$O/described-head.txt" && echo "the same on the change, 24 pages"
FILES=2 SMALL=1 node "$H/newpages.mjs" "$O"; mkdir -p "$V/small"; mv "$O"/small-* "$V/small/"
many() { while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done; }
for a in 1 0; do for t in head par; do while read -r g f; do for x in 0 1; do many
  RV_NEWPAGES="$O/$a-$t-$g-$x.tsv" RV_APP=$a RV_TURN=1 RV_GEN=$g RV_FLEX=$x RV_FROM=$((${SEEDS:-0}+f+x*10000)) RV_ROUNDS=${ROUNDS:-1500} "$V/gen-$t" --nocapture > "$O/$a-$t-$g-$x.log" 2>&1 & done; done <<< $'pend 1800000\nclass 1500000\non 1700000\nshow 1900000\nfield 2000000'; done; done; wait
echo "programs that ended: $(grep -al '^test result: ok' "$O"/*.log | wc -l) of 40, lines $(cat "$O"/*.tsv | wc -l), $(du -sh "$O" | cut -f1)"; [ "$(grep -al '^test result: ok' "$O"/*.log | wc -l)" = 40 ]
node --max-old-space-size=6000 "$H/newpages.mjs" "$O"
