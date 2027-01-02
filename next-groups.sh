source "$K/setup.sh"; (build "$W/main" "$W/rv-main") & a=$!; (build "$W/new" "$W/rv-new") & b=$!; wait $a; wait $b; if cmp -s "$W/rv-main" "$W/rv-new"; then echo 'one program'; exit 1; fi
CARGO_TARGET_DIR="$W/new/t" cargo build -q --locked --profile unit-perf --manifest-path "$W/new/native/rust/Cargo.toml" -p bake-css-lint; cp "$W/new/t/unit-perf/bake-css-lint" "$W/lint"
test -z "${BAKE_CSS_LINT:-}"; export MAIN=$W/rv-main NEW=$W/rv-new LINT=$W/lint PW=$RUNNER_TEMP/pw/package.json FONT=$W/new/packages/core/fonts/GeistMono-Variable.ttf OUT=$W/out
ids=(); for q in $SETS; do (TOL=0.3 GROUP=1 NOCONTROL=1 PAGES=$K/g$q.json stdbuf -oL node "$K/drive.mjs" "g$q" 1 1 "${q%-*}") & ids+=($!); done; bad=0; for i in "${ids[@]}"; do wait $i || bad=1; done; exit $bad
