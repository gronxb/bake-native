source "$K/setup.sh"; (build "$W/main" "$W/rv-main") & a=$!; (build "$W/new" "$W/rv-new") & b=$!; wait $a; wait $b; if cmp -s "$W/rv-main" "$W/rv-new"; then echo 'one program'; exit 1; fi
CARGO_TARGET_DIR="$W/new/t" cargo build -q --locked --profile unit-perf --manifest-path "$W/new/native/rust/Cargo.toml" -p bake-css-lint; cp "$W/new/t/unit-perf/bake-css-lint" "$W/lint"
test -z "${BAKE_CSS_LINT:-}"; export MAIN=$W/rv-main NEW=$W/rv-new LINT=$W/lint PW=$RUNNER_TEMP/pw/package.json FONT=$W/new/packages/core/fonts/GeistMono-Variable.ttf OUT=$W/out
(node "$K/drive.mjs" table3 1 1 280) & a=$!
# The author's pages sit in flex boxes of the page as mine do; here at one device pixel for each CSS pixel.
GROUP=1 NOCONTROL=1 PAGES=$K/lost2.json stdbuf -oL node "$K/drive.mjs" lost2 1 1 280; wait $a
