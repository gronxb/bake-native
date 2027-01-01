#!/bin/bash
# The differential test of CSS values, with the list of each commit, with the list of the other one, and with more random cases.
R=${1:?} L=$1/logs X=tests/conformance/css/chromium-xfail.json; say() { echo "$(date +%T) $*" | tee -a $L/summary.txt; }
export CARGO_INCREMENTAL=0 CARGO_PROFILE_DEV_DEBUG=0
node --version; cd $R/head || exit 9; git checkout -q -- .; cp $X $R/list-head.json
pnpm install --frozen-lockfile > $L/install.log 2>&1; say "install exit $?"
pnpm --filter @bake-native/parity-tests exec playwright install --with-deps chromium > $L/browser.log 2>&1; say "browser exit $?"
git -C $R/par checkout -q -- .; cp $R/par/$X $R/list-par.json
( cd $R/par; pnpm install --frozen-lockfile > $L/install-par.log 2>&1; say "install parent exit $?" )
run() { n=$1 side=$2 list=$3; shift 3; cd $R/$side; cp $R/list-$list.json $X; CARGO_TARGET_DIR=$R/t-css-$side node tools/conformance/css-diff/run-chromium-diff.ts "$@" > $L/cssdiff-$n.log 2>&1; say "CSSDIFF $n exit $?: $(grep -h 'Differential Oracle' $L/cssdiff-$n.log | tr '\n' ' ')"; grep -A4 -hE '^(Unexpected|Stale|Missing)' $L/cssdiff-$n.log | head -12; git checkout -q -- $X; }
run head-own head head; run head-parent-list head par; run parent-own par par; run parent-head-list par head
run head-random head head --fuzz=3000 --seed=71901; run parent-random par par --fuzz=3000 --seed=71901
cd $R/head; PWREQ=$R/head/tests/parity/package.json node $R/files/chrome-own.mjs $L/own-head.txt $L/own-chrome.txt > $L/chrome-own.log 2>&1; say "chrome own exit $?: $(tr '\n' ' ' < $L/chrome-own.log | cut -c1-300)"
PWREQ=$R/head/tests/parity/package.json node $R/files/chrome-page.mjs $L/page-chrome.txt > $L/chrome-page.log 2>&1; say "chrome page exit $?: $(tr '\n' ' ' < $L/chrome-page.log)"
pnpm exec vitest run tools/conformance/css-diff > $L/vitest-cssdiff.log 2>&1; say "vitest css-diff exit $?: $(grep -hE 'Tests|Test Files' $L/vitest-cssdiff.log | tr '\n' ' ')"
git status --short | head; rm -rf "${R:?}/t-css-head" "${R:?}/t-css-par"
