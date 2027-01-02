set -eu; P=$W/mine/probe; t=text_words_of_another_display
for d in first old new; do [ $d = new ] || cp new/native/rust/crates/bake-core/tests/$t.rs $d/native/rust/crates/bake-core/tests/; (cd $d/native/rust; CARGO_TARGET_DIR=$T/r-$d CARGO_BUILD_BUILD_DIR=$T/r-$d cargo test --locked -p bake-core --features url-ffi --test $t --no-run > $L/r-$d.txt 2>&1 || { grep -A12 "^error" $L/r-$d.txt | head -60; }) & done; wait
for d in first old new; do x=$(find $T/r-$d -type f -perm -u+x -name "$t-*" ! -name '*.d' | head -1); echo "### $d"; for n in $($x --list | sed -n 's/: test$//p'); do e=0; $x --exact $n > $L/x.txt 2>&1 || e=$?; echo "TEST $d $n exit $e"; [ $e = 0 ] || grep -A8 "panicked\|signal" $L/x.txt | cut -c1-260 | head -12; done; done
rm -rf "$T"/r-*
for d in main old new always; do bash $P/build.sh $d "--profile unit-perf" rv_hand2 & done; wait
for d in main old new always; do "$T/rv_hand2-$d" --nocapture > "$L/hand-$d.txt" 2>&1 || true; echo "HAND $d right $(grep -c '| right |' $L/hand-$d.txt) wrong $(grep -c '| WRONG |' $L/hand-$d.txt) texts sent $(grep -oE '\| sent [0-9]+' $L/hand-$d.txt | awk '{s+=$3} END {print s}')"; done
