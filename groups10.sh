source "$K/setup.sh"; (build "$W/main" "$W/rv-main") & a=$!; (build "$W/new" "$W/rv-new") & b=$!; wait $a; wait $b; if cmp -s "$W/rv-main" "$W/rv-new"; then echo 'one program'; exit 1; fi
CARGO_TARGET_DIR="$W/new/t" cargo build -q --locked --profile unit-perf --manifest-path "$W/new/native/rust/Cargo.toml" -p bake-css-lint; cp "$W/new/t/unit-perf/bake-css-lint" "$W/lint"
test -z "${BAKE_CSS_LINT:-}"; export MAIN=$W/rv-main NEW=$W/rv-new LINT=$W/lint PW=$RUNNER_TEMP/pw/package.json FONT=$W/new/packages/core/fonts/GeistMono-Variable.ttf OUT=$W/out
# The tolerance and the number of pages are checked first on 5 pages, then on all 41. Each page has its own scale and style sheet.
one() { stdbuf -oL node "$K/drive.mjs" "$@"; }; export TOL=1.01 GROUP=1 NOCONTROL=1
PAGECOUNT=5 EXPECT=2 ONLYCOUNT=1 PAGES=$K/first5.json one lost2 1 1 280
# Scrolled both ways now: the four of t4 had a range on the left only. x17: margins in per cent, each page as small as it goes. All at once.
ids=(); (TOL=1.01 PAGECOUNT=41 EXPECT=35 PAGES=$K/last41.json one lost2 1 1 280) & ids+=($!); export TOL=0.3
for w in 280 390; do (PAGES=$K/t4.json one rtl 1 1 $w) & ids+=($!); done; for w in 280 390 768; do (PAGES=$K/x17.json one percent 1 1 $w) & ids+=($!); done
# The author's own tool with its old seeds: which pages lose a value at this commit?
(unset TOL GROUP NOCONTROL; NEWSEED= SETS='gb ag px' bash "$K/author.sh") & ids+=($!)
bad=0; for i in "${ids[@]}"; do wait $i || bad=1; done; exit $bad
