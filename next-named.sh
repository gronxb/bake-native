source "$K/setup.sh"; (build "$W/main" "$W/rv-main") & a=$!; (build "$W/new" "$W/rv-new") & b=$!; wait $a; wait $b; if cmp -s "$W/rv-main" "$W/rv-new"; then echo 'one program'; exit 1; fi
CARGO_TARGET_DIR="$W/new/t" cargo build -q --locked --profile unit-perf --manifest-path "$W/new/native/rust/Cargo.toml" -p bake-css-lint; cp "$W/new/t/unit-perf/bake-css-lint" "$W/lint"
test -z "${BAKE_CSS_LINT:-}"; export MAIN=$W/rv-main NEW=$W/rv-new LINT=$W/lint PW=$RUNNER_TEMP/pw/package.json FONT=$W/new/packages/core/fonts/GeistMono-Variable.ttf OUT=$W/out
# The pages that the table names, each with its own scale: right now, or still lost? NAMED is the number of pages that must be measured.
export NOCONTROL=1 GROUP=1; one() { stdbuf -oL node "$K/drive.mjs" "$@"; }; ids=()
(TOL=1.01 NAMED=41 PAGES=$K/last41.json one named 1 1 280) & ids+=($!)
for q in 280,9 390,7 768,1; do (TOL=0.3 NAMED=${q#*,} PAGES=$K/x17.json one percent 1 1 ${q%,*}) & ids+=($!); done
for w in 280 390; do (TOL=0.3 NAMED=2 PAGES=$K/t4.json one rtl 1 1 $w) & ids+=($!); done
bad=0; for i in "${ids[@]}"; do wait $i || bad=1; done; exit $bad
