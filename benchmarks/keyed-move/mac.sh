#!/bin/bash
# The #550 bench on a Mac: bash mac.sh REPO BASE HEAD
#   REPO  a clone with node_modules (for esbuild) that has both commits
#   BASE  a008b8323, HEAD  the fix
# Needs BAKE_HERMES_ARTIFACTS (macOS build of the pinned Hermes). SMOKE=1 stops after the smoke run.
# Builds in its own folder, one target and one build folder per side, and removes them at the end.
# The results stay in OUT (default ~/bn-550-bench-results).
set -euo pipefail
REPO=$(cd "$1" && pwd); BASE=$2; HEAD=$3
: "${BAKE_HERMES_ARTIFACTS:?set it to the macOS Hermes artifacts}"
export BAKE_HERMES_ARTIFACTS
KIT=$(cd "$(dirname "$0")" && pwd)
OUT=${OUT:-$HOME/bn-550-bench-results}
PAIRS=40
RUN=$(mktemp -d /private/tmp/bn-550-bench.XXXXXX)
mkdir -p "$OUT"
if ls "$OUT"/*.log >/dev/null 2>&1; then echo "$OUT has results of an earlier run"; exit 1; fi

free_gb() { df -g "$RUN" | awk 'NR == 2 { print $4 }'; }
clean() {
  for side in base head; do git -C "$REPO" worktree remove --force "$RUN/$side" 2>/dev/null || true; done
  rm -rf "$RUN"
}
trap clean EXIT
if [ "$(free_gb)" -lt 40 ]; then echo "less than 40 GB free"; exit 1; fi

ESBUILD=${ESBUILD:-$(ls -d "$REPO"/node_modules/.pnpm/esbuild@*/node_modules/esbuild | tail -1)}
export ESBUILD
for side in base head; do
  commit=$BASE; [ $side = head ] && commit=$HEAD
  git -C "$REPO" worktree add -q --detach "$RUN/$side" "$commit"
  echo "$side $(git -C "$RUN/$side" rev-parse HEAD)" | tee -a "$OUT/commits.txt"
  CARGO_TARGET_DIR="$RUN/target-$side" CARGO_BUILD_BUILD_DIR="$RUN/build-$side" \
    cargo build --release --locked --manifest-path "$RUN/$side/native/rust/Cargo.toml" -p bake-jsi --bin bake_headless
  node "$KIT/kit.mjs" bundle "$RUN/$side" "$RUN/$side-same.js" same move
  node "$KIT/kit.mjs" bundle "$RUN/$side" "$RUN/$side-moves.js" moves move
  node "$KIT/kit.mjs" bundle "$RUN/$side" "$RUN/$side-check.js" moves move check
done
node "$KIT/kit.mjs" bundle "$RUN/head" "$RUN/head-reinsert.js" moves reinsert
exe() { echo "$RUN/target-$1/release/bake_headless"; }
shasum -a 256 "$(exe base)" "$(exe head)" | tee "$OUT/hashes.txt"
if cmp -s "$(exe base)" "$(exe head)"; then echo "both sides have the same binary"; exit 1; fi

# Smoke: base must show the bug, head must not, and every bundle must give all rows.
if node "$KIT/kit.mjs" run "$(exe base)" "$RUN/base-check.js" >"$RUN/smoke" 2>&1; then echo "base keeps the order"; exit 1; fi
grep -q 'WRONG ORDER' "$RUN/smoke" || { cat "$RUN/smoke"; exit 1; }
node "$KIT/kit.mjs" run "$(exe head)" "$RUN/head-check.js"
for name in base-same base-moves head-same head-moves head-reinsert; do
  echo "$name $(node "$KIT/kit.mjs" run "$(exe ${name%%-*})" "$RUN/$name.js")"
done
if [ "${SMOKE:-}" = 1 ]; then echo "smoke ok"; exit 0; fi

SAME='start-1000 append-1 remove-1 text-1 remove-1000'
MOVES='move-1-of-1000 move-1-of-1000-per-shown-row reverse-1000 reverse-1000-per-shown-row'
# campaign NAME ROWS EXE_A BUNDLE_A EXE_B BUNDLE_B: pairs in the order AB, BA.
campaign() {
  local log="$OUT/$1.log" n side order exe bundle
  node "$KIT/../paired-runs.mjs" init "$log" $PAIRS $2
  for n in $(seq 1 $PAIRS); do
    order='base head'; [ $((n % 2)) = 0 ] && order='head base'
    for side in $order; do
      exe=$3 bundle=$4; [ $side = head ] && exe=$5 bundle=$6
      node "$KIT/../paired-runs.mjs" json "$log" $side $n node "$KIT/kit.mjs" run "$exe" "$bundle"
    done
  done
  echo "== $1"; node "$KIT/../paired-runs.mjs" compare "$log" | tee "$OUT/$1.tsv"
}
# Base against base comes first: its interval is the noise.
campaign same-base-base "$SAME" "$(exe base)" "$RUN/base-same.js" "$(exe base)" "$RUN/base-same.js"
campaign same-base-head "$SAME" "$(exe base)" "$RUN/base-same.js" "$(exe head)" "$RUN/head-same.js"
campaign moves-base-base "$MOVES" "$(exe base)" "$RUN/base-moves.js" "$(exe base)" "$RUN/base-moves.js"
campaign moves-base-head "$MOVES" "$(exe base)" "$RUN/base-moves.js" "$(exe head)" "$RUN/head-moves.js"
# On head only: A removes and inserts the rows, B moves them.
campaign head-reinsert-move "$MOVES" "$(exe head)" "$RUN/head-reinsert.js" "$(exe head)" "$RUN/head-moves.js"
