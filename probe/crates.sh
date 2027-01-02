set -eu; cd new/native/rust; export CARGO_TARGET_DIR=$T/t CARGO_BUILD_BUILD_DIR=$T/t
cargo test --locked -p bake-core -p bake-abi -p bake-host-android --features bake-core/url-ffi --no-fail-fast > "$L/crates.txt" 2>&1 || echo "EXIT $?"
grep -E "^test result|^error|FAILED|^failures|panicked" "$L/crates.txt" | sort | uniq -c | sort -rn | head -60; grep "^test result" "$L/crates.txt" | awk '{p+=$4;f+=$6;i+=$8} END {print "ALL passed",p,"failed",f,"ignored",i,"in",NR,"programs"}'
grep -B2 -A30 "^failures:" "$L/crates.txt" | head -150 || true; grep "^warning" -A6 "$L/crates.txt" | head -40 || true
# The new test file on the two commits before: it has to be red there.
cd $W; t=text_words_of_another_display
for d in first old; do cp new/native/rust/crates/bake-core/tests/$t.rs $d/native/rust/crates/bake-core/tests/; (cd $d/native/rust; CARGO_TARGET_DIR=$T/r-$d CARGO_BUILD_BUILD_DIR=$T/r-$d cargo test --locked -p bake-core --features url-ffi --test $t --no-run > $L/r-$d.txt 2>&1 || { grep -A12 "^error" $L/r-$d.txt | head -60; }) & done; wait
mkdir -p $T/r-new; cp $(find $T/t -type f -perm -u+x -name "$t-*" ! -name '*.d' | head -1) $T/r-new/
for d in first old new; do x=$(find $T/r-$d -type f -perm -u+x -name "$t-*" ! -name '*.d' | head -1); echo "### $d"; for n in $($x --list | sed -n 's/: test$//p'); do e=0; $x --exact $n > $L/x.txt 2>&1 || e=$?; echo "TEST $d $n exit $e"; [ $e = 0 ] || grep -A8 "panicked\|signal" $L/x.txt | cut -c1-260 | head -12; done; done
