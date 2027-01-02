#!/usr/bin/env bash
# proof.sh <folder with `par` and `head`> <this folder>: single cases, calibrations by way, every test of bake-core, and ASan.
. "$2/lib.sh"; echo "seeds of the calibrations from ${SEEDS:-0} on"
for t in par head; do build $t rv_small small-$t; build $t rv_told told-$t; echo "== the smallest page, $t"; "$V/bin-small-$t" --nocapture 2>&1 | grep -a SMALL
  echo "== names that do not change, $t"; for c in "fixed-none-10" "fixed-group-10" "fixed-group-10 1" "fixed-for-10 1" "fixed-for-1000 1"; do set -- $c; env ${2:+RV_OWN=1} RV_N=10 RV_STYLE=$1 "$V/bin-told-$t" --nocapture --test-threads 1 2>&1 | grep -a TOLD; done; done
echo "== the smallest page when each new text asks for a layout"; (cd "$V/head"; python3 -I "$H/mut4.py" always-layout) && build head rv_small small-layout || exit 1; git -C "$V/head" checkout -q -- .; "$V/bin-small-layout" --nocapture 2>&1 | grep -a SMALL
build head rv_ways ways; B=$V/bin-ways
echo "== the 14 cases"; while read -r s i n; do env $([ $s = 4053 ] && echo RV_FORCE=1) RV_FLEX=1 RV_CAL=through RV_CALAT=$i RV_CALEL=$n RV_FROM=$s RV_ROUNDS=1 "$B" --nocapture 2>&1 | grep -a "^CAL\|^WAY\|^NOWAY\|panicked"; done < "$H/cases14.txt" | tee "$O/cases.txt"
[ "$(grep -c '^CAL.*found' "$O/cases.txt")" = 14 ] && ! grep -q MISSED "$O/cases.txt"; verdict "14 of 14 cases found" $?
row() { for i in 0 1 2 3; do many; RV_FLEX=1 RV_DESC=1 RV_FORS=1 RV_CAL=$1 RV_WAY="$2" RV_FROM=$((${SEEDS:-0} + $3 + i * 20000)) RV_ROUNDS=$([ $1 = reader ] && echo 3000 || echo 20000) "$B" --nocapture > "$O/w-$1-$3-$i.txt" 2>&1 & done; wait; q="$O/w-$1-$3-?.txt"
  f=$(cat $q | grep -ac '^CAL.*found') m=$(cat $q | grep -ac '^CAL.*MISSED') c=$(cat $q | grep -ac '^NOWAY.*CHANGED') e=$(grep -al '^test result: ok' $q | wc -l)
  echo "$1, $2: found $f, MISSED $m, no way: same $(cat $q | grep -ac '^NOWAY.*same'), CHANGED OUTPUT $c, ended $e of 4"; [ "$f" -ge 30 ] && [ "$m" = 0 ] && [ "$e" -eq 4 ]; verdict "$1 $2, at least 30 found and 0 missed" $?; }
echo "== calibrations by way"; row noentry aria-labelledby 500000; row noentry aria-describedby 600000; row noentry aria-errormessage 700000; row noentry for 800000
row reader aria-labelledby 1000000; row reader aria-describedby 1100000; row reader aria-errormessage 1200000; row reader for 1300000; row reader "label around" 1400000
sum() { grep -aE '^error|^test .*FAILED|panicked|ERROR: Addr' -A3 "$1" | cut -c1-240 | head -30; grep -a '^test result' "$1" | awk '{p+=$4;f+=$6;i+=$8}END{print NR+0" suites, "p+0" passed, "f+0" failed, "i+0" ignored"; exit !(p>0 && f==0)}'; }
cd "$V/head/native/rust"; git status --short; code=0
cargo test --locked --no-fail-fast -p bake-core --features url-ffi > "$O/all.txt" 2>&1 || code=$?; echo "== all of bake-core: exit $code"; sum "$O/all.txt" && [ $code = 0 ]; verdict "all of bake-core" $?
code=0; cargo test --locked -p bake-abi native_host::ops::tests > "$O/abi.txt" 2>&1 || code=$?; echo "== bake-abi, effects: exit $code"; sum "$O/abi.txt" && [ $code = 0 ]; verdict "bake-abi effects" $?
# As on a Mac, where there is no leak check: the mock pages of the tests are not freed at their end.
export RUSTFLAGS=-Zsanitizer=address ASAN_OPTIONS=detect_leaks=0 CARGO_TARGET_DIR="$V/t-asan" RUST_MIN_STACK=268435456; A="cargo +nightly test --target x86_64-unknown-linux-gnu --locked --no-fail-fast"
code=0; $A -p bake-core --features url-ffi --lib --test label_table --test label_press --test label_references --test late_names --test hidden_texts --test hidden_parts --test label_inputs --test pseudo_elements --test referenced_fields > "$O/asan.txt" 2>&1 || code=$?; echo "== ASan, library and 9 files: exit $code"; sum "$O/asan.txt" && [ $code = 0 ]; verdict "ASan bake-core" $?
code=0; $A -p bake-abi a_text_that_comes_back > "$O/asan-abi.txt" 2>&1 || code=$?; echo "== ASan, bake-abi, a text that comes back: exit $code"; sum "$O/asan-abi.txt" && [ $code = 0 ]; verdict "ASan bake-abi" $?
git -C "$V/head" status --short; echo DONE; exit $FAIL
