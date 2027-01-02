#!/usr/bin/env bash
# parts.sh <folder with `par` and `head`> <this folder>: the tests on the change, without each repair, and on the parent.
set -u; V=$1 P=$2 bad=0; export RUST_BACKTRACE=0; H=native/rust/crates/bake-core/src/doc/host_apply.rs T=native/rust/crates/bake-core/tests
run() { local tree=$1; shift; (cd "$V/$tree"; CARGO_TARGET_DIR="$V/t-$tree" cargo test --locked --no-fail-fast --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi "$@" 2>&1); }
short() { grep -aE "^error|^test result|^test .*FAILED|panicked at|wrong:|shown before|^hidden, class|^(at once|its parent|it hides)" -A2 | grep -v "^--$\|^$" | cut -c1-900 | head -${1:-60}; }
echo "== the change, all of bake-core"; run head > "$V/all.txt" || bad=1; grep -a "FAILED\|^error" "$V/all.txt" | head -20
echo "suites $(grep -ac '^test result' "$V/all.txt"), passed $(grep -ao '[0-9]* passed' "$V/all.txt" | awk '{s+=$1}END{print s}'), failed $(grep -ao '[0-9]* failed' "$V/all.txt" | awk '{s+=$1}END{print s}')"
echo "== the change, the tests of this question"; run head --test hidden_texts --test hidden_parts | short 80
for v in no-place no-mark; do cp "$P/host_apply.$v" "$V/head/$H"; echo "== $v"; git -C "$V/head" diff --stat | cat; run head --test hidden_texts --test hidden_parts | short; done; git -C "$V/head" checkout -q -- $H
echo "== the parent"; cp "$V/head/$T/hidden_texts.rs" "$V/head/$T/hidden_parts.rs" "$V/par/$T/"; run par --test hidden_texts --test hidden_parts | short 90; rm "$V/par/$T/hidden_texts.rs" "$V/par/$T/hidden_parts.rs"
git -C "$V/head" status --short; git -C "$V/par" status --short; exit $bad
