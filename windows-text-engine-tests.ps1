# Windows run for the text tests of bake-host-gpui. Not part of the pull request.
# Plain lines: run the file in a clean checkout, or type them one by one.
# $main: main with #907, without the fix.   $fix: the same main plus the fix.
$main = '913a1a81d27524185286d29b4c55ade9974ef9f9'
$fix = 'f816263db5ad510fff83d8f3dd3d9ba3f2c5a04e'

# 1. main: the cause.
git checkout --detach $main
# Expected: 1 passed.
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --lib -- inline_boxes_and_multi_family
# Expected: 1 passed, 1 failed. A host is made first, then the inline test is red.
# Left: the widths 15.390625, 4.0 and 21.953125. Right: 16.0, 8.0 and 18.0.
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --lib -- --test-threads=1 load_bundle_falls_back_to_js_when_explicit_baked_mismatches_bundle inline_boxes_and_multi_family

# 2. The fix: the whole library five times. Expected each time: 0 failed.
git checkout --detach $fix
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --lib
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --lib
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --lib
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --lib
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --lib

# 3. The fix: the two new files. Expected: 3 passed, and 2 passed.
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --test inline_text_scene --test text_measure_chromium

# 4. The fix: the whole crate once. Expected: 0 failed.
cargo test --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-host-gpui --no-fail-fast
