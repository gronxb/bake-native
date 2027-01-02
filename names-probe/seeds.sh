#!/usr/bin/env bash
# seeds.sh <folder with the trees `par` and `head`> <this folder>: random pages on both commits. app=1: only pages that an app can build.
set -u; V=$1 H=$2 O=$1/out; mkdir -p "$O"; export RUST_BACKTRACE=0
for t in par head; do (cp "$H/rv_gen.rs" "$V/$t/native/rust/crates/bake-core/tests/"; cd "$V/$t"; CARGO_TARGET_DIR="$V/t-$t" cargo test --locked --manifest-path native/rust/Cargo.toml --no-run -p bake-core --features url-ffi --test rv_gen > "$O/build-$t.txt" 2>&1 || { tail -40 "$O/build-$t.txt"; exit 1; }
  p=$(grep -o '(.*rv_gen-[0-9a-f]*)' "$O/build-$t.txt" | tr -d '()'); cp "$([ -x "$p" ] && echo "$p" || echo "$V/$t/$p")" "$V/gen-$t") || exit 1; done; sha256sum "$V"/gen-*
run() { RV_APP=$1 RV_TURN=1 RV_GEN=$3 RV_CAL="$5" RV_FLEX=$6 RV_FROM=$(($4+$6*10000)) RV_ROUNDS=1500 "$V/gen-$2" --nocapture > "$O/$1-$2-$3$7-$6.txt" 2>&1; }
many() { while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done; }
echo "== A. 3,000 rounds per mode, the same seeds"
for a in 1 0; do for t in head par; do while read -r g f; do for x in 0 1; do many; run $a $t $g $f "" $x "" & done; done <<< $'pend 1800000\nclass 1500000\non 1700000\nshow 1900000'; done; done; wait
python3 -I "$H/seeds.py" "$O" || exit 1
[ -z "${PAGES_ONLY:-}" ] || { echo "wrong with the change, pages that an app can build:"; cat "$O"/1-head-*.txt | grep -a "\(^\|\.\.\. \)W \|^PANIC" | cut -c1-400; exit 0; }
echo "== B. calibrations on the change, only pages that an app can build"
i=0; while read -r m c; do i=$((i+1)); for x in 0 1; do many; run 1 head $m $((1900000+i*100000)) "$c" $x "-cal$i" & done; wait
  q="$O/1-head-$m-cal$i-?.txt"; echo "$c ($m): found $(cat $q | grep -ac '^CAL.*found'), MISSED $(cat $q | grep -ac '^CAL.*MISSED'), panics $(cat $q | grep -ac '^PANIC'), ended $(grep -al '^test result: ok' $q | wc -l) of 2"; cat $q | grep -a 'MISSED\|^PANIC' | head -3 | cut -c1-300; done <<'LIST'
show stays
class stays
show old words in the page
show old words at the host
show freed
LIST
echo "== C. the smallest pages"
small() { for t in head par; do echo "######## $2 $t app=$1"; RV_APP=$1 timeout 600 python3 -I "$H/shrink1.py" "$V/gen-$t" $2 $3 $4 "$5"; done; }
while read -r s f w pat; do for a in 1 0; do small $a $s $f $w "$pat"; done; done <<'LIST'
1900109 0 2 host words
1900164 0 3 host words
1900041 0 0 host words
1910369 1 0 
1910934 1 1 page has
LIST
echo "== C2. 1711281, the limit of a text with .on .s::after in a hidden element"; for a in 1 0; do RV_MODE=on small $a 1711281 1 5 ""; done
echo "== D. every other wrong seed of the change that an app can build"
while read -r s f w; do small 1 $s $f $w ""; done < <(grep -v '^\(1900109\|1900164\|1900041\|1910369\|1910934\) ' "$O/left.txt" | head -25)
echo DONE
