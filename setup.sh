# setup.sh: both commits in $W/main and $W/new, the probe and the lint built for each. Sets MAIN, NEW, LINT, PW, FONT, OUT.
set -euo pipefail; W=$RUNNER_TEMP/w; mkdir -p "$W/out"; cd "$GITHUB_WORKSPACE/repo"
test "$(git rev-parse HEAD 'HEAD^{tree}' | xargs)" = "$HEAD_SHA $TREE"; git fetch -q --depth 1 origin "$BASE_SHA"
git worktree add -q --detach "$W/main" "$BASE_SHA"; git worktree add -q --detach "$W/new" "$HEAD_SHA"; for v in main new; do echo "$v $(git -C "$W/$v" rev-parse HEAD 'HEAD^{tree}' | xargs)"; done
build() { # <checkout> <program to write>
  cp "$K/rv.rs" "$1/native/rust/crates/bake-core/examples/rv.rs"; perl -pi -e 's/^    tree: TaffyTree<\*mut Node>,/    pub tree: TaffyTree<*mut Node>,/' "$1/native/rust/crates/bake-core/src/layout.rs"; grep -c '^    pub tree: TaffyTree' "$1/native/rust/crates/bake-core/src/layout.rs" > /dev/null
  CARGO_TARGET_DIR="$1/t" cargo build -q --locked --profile unit-perf --manifest-path "$1/native/rust/Cargo.toml" -p bake-core --example rv; cp "$1/t/unit-perf/examples/rv" "$2"; rm "$1/native/rust/crates/bake-core/examples/rv.rs"; git -C "$1" checkout -q -- native/rust/crates/bake-core/src/layout.rs; echo "built $2 $(sha256sum "$2" | cut -c1-16) at $(date +%T)"; }
