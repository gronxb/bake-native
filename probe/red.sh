# The new test with the `type` branch of the version before: red. And with the repair: green.
set -u; cd $W/new/native/rust; export CARGO_TARGET_DIR=$T/t CARGO_BUILD_BUILD_DIR=$T/t; A=crates/bake-core/src/doc/attributes.rs; N=crates/bake-core/src/doc/names.rs
run() { cargo test --locked -p bake-core --features url-ffi --lib names:: > "$L/$1.txt" 2>&1; echo "== $1: exit $?"; grep -E "^test |^error|^test result" "$L/$1.txt"; grep -A6 "panicked" "$L/$1.txt" | cut -c1-240 | head -40; }
run new; cp $A $T/a; cp $W/old/native/rust/$A $A; git diff --stat; run old; cp $T/a $A
# A second way to be wrong: the work never starts for a new `type` either.
sed -i 's/&& (\*node).get_attr("type") != value {/\&\& false {/' $A; git diff --stat; run never; cp $T/a $A; git status --short
