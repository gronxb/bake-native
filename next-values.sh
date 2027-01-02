source "$K/setup.sh"; (build "$W/main" "$W/rv-main") & a=$!; (build "$W/new" "$W/rv-new") & b=$!; wait $a; wait $b; if cmp -s "$W/rv-main" "$W/rv-new"; then echo 'one program'; exit 1; fi
CARGO_TARGET_DIR="$W/new/t" cargo build -q --locked --profile unit-perf --manifest-path "$W/new/native/rust/Cargo.toml" -p bake-css-lint; cp "$W/new/t/unit-perf/bake-css-lint" "$W/lint"
test -z "${BAKE_CSS_LINT:-}"; export MAIN=$W/rv-main NEW=$W/rv-new LINT=$W/lint PW=$RUNNER_TEMP/pw/package.json FONT=$W/new/packages/core/fonts/GeistMono-Variable.ttf OUT=$W/out
node "$K/drive.mjs" chain 1 1 280
# $SETS: "<set>,<count>,<seed>,<vw> ..."
export MIN=200; printf '%s\n' $SETS | tr , ' ' | xargs -P 4 -L 1 stdbuf -oL node "$K/drive.mjs"
if [[ "$SETS" == *own,* ]]; then for v in main new; do echo "== $v"; node "$K/calls.mjs" "$W/$v"; done; fi
if [[ "$SETS" == *hand,* ]]; then git -C "$GITHUB_WORKSPACE/repo" fetch -q --depth 1 origin a022cfae66742101880c9b5ff5db1c9321aab8b4; mkdir "$W/author" "$W/sets"; git -C "$GITHUB_WORKSPACE/repo" archive a022cfae66742101880c9b5ff5db1c9321aab8b4 .github/probe/layout-pages | tar x -C "$W/author"
OUT=$W/sets python3 "$W/author/.github/probe/layout-pages/pages/charts.py"; printf '%s\n' 320 390 768 1280 | PAGES=$W/sets/charts.json xargs -P 4 -I{} stdbuf -oL node "$K/drive.mjs" charts 1 1 {}; fi
