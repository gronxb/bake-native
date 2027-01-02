set -eu; cd new/native/rust; export CARGO_TARGET_DIR=$T/t CARGO_BUILD_BUILD_DIR=$T/t
cargo test --locked -p bake-core -p bake-abi -p bake-host-android --features bake-core/url-ffi --no-fail-fast > "$L/crates.txt" 2>&1 || echo "EXIT $?"
grep -E "^test result|^error|FAILED|^failures|panicked" "$L/crates.txt" | sort | uniq -c | sort -rn | head -60; grep "^test result" "$L/crates.txt" | awk '{p+=$4;f+=$6;i+=$8} END {print "ALL passed",p,"failed",f,"ignored",i,"in",NR,"programs"}'
grep -B2 -A30 "^failures:" "$L/crates.txt" | head -150 || true; grep "^warning" -A6 "$L/crates.txt" | head -40 || true
