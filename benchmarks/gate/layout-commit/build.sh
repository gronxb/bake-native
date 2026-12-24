#!/bin/bash
# build.sh <checkout> <out> : builds the program of one checkout as <out>/layout_commit. The checkout must be clean, with node_modules and
# native/hermes/artifacts. The two files of the bench are copied in and removed again.
set -euo pipefail
kit=$(cd "$(dirname "$0")" && pwd); src=$(cd "$1" && pwd); mkdir -p "$2"; out=$(cd "$2" && pwd)
cd "$src"; test -z "$(git status --porcelain)" || { echo "$src is not clean" >&2; exit 1; }
tests=native/rust/crates/bake-jsi/tests
test ! -e $tests/layout_commit.rs && test ! -e $tests/layout_commit.js || { echo "the checkout already has a bench file" >&2; exit 1; }
trap 'cd "$src"; rm -f $tests/layout_commit.rs $tests/layout_commit.js' EXIT
git rev-parse HEAD | tee "$out/layout_commit.commit"
node "$kit/bundle.mjs" "$src" "$tests/layout_commit.js"
cp "$tests/layout_commit.js" "$out/layout_commit.js" # what was measured, to read later
cp "$kit/layout_commit.rs" $tests/
export BAKE_HERMES_ARTIFACTS=$src/native/hermes/artifacts
program=$(cd native/rust && CARGO_PROFILE_RELEASE_STRIP=false cargo test --release --locked -p bake-jsi --test layout_commit --no-run --message-format json |
  python3 -c 'import json,sys; print([m["executable"] for m in map(json.loads, sys.stdin) if m.get("executable")][-1])')
cp "$program" "$out/layout_commit"
echo "built layout_commit in $out"
