set -euo pipefail
R=$GITHUB_WORKSPACE/native/rust; B=$GITHUB_WORKSPACE/b1731; cd $B; mkdir -p bin
export CARGO_INCREMENTAL=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_PROFILE_DEV_DEBUG=0
build() { # name, tree
  mkdir -p $2/crates/bake-core/examples; cp b1731.rs $2/crates/bake-core/examples/
  cargo build -q --release --config profile.release.strip=false --manifest-path $2/Cargo.toml -p bake-core --example b1731 --target-dir $B/target
  cp target/release/examples/b1731 bin/$1; }
F=$R/crates/bake-text/src/line_search.rs
mkdir parent; git -C $GITHUB_WORKSPACE archive $PARENT native | tar x -C parent
cp $F /tmp/f
for v in never:4000000000 always:0; do sed -i "s/else { \([0-9]*\) };/else { ${v#*:} };/" $F; grep -n 'const MANY_LINES' $F; build ${v%:*} $R; cp /tmp/f $F; touch $F; done
build new $R; build parent $B/parent/native/rust
ls -la bin; sha256sum bin/*
python3 run.py
python3 time.py
