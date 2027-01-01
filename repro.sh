#!/bin/bash
# repro.sh <repository at the base> <repository at the head> <new folder for results> [page/step/node ...]
# Pages named: runs only them (seconds after the build) and shows each. None named: all pages and the whole comparison.
# It adds one test file to both repositories and removes it again.
set -e
P=$(cd "$(dirname "$0")" && pwd); B=$(cd "$1" && pwd); H=$(cd "$2" && pwd); mkdir -p "$3"; R=$(cd "$3" && pwd); shift 3
T=native/rust/crates/bake-core/tests/probe1729.rs
trap 'rm -f "$B/$T" "$H/$T"' EXIT
node "$P/numbers.mjs" "$B" "$H" | tee "$R/numbers.txt"
if [ $# -gt 0 ]; then
  python3 - "$P/pages.txt" "$R/pages.txt" "$@" <<'PY'
import sys
ids={a.split('/')[0] for a in sys.argv[3:]}; on=False
with open(sys.argv[2],'w') as o:
    for l in open(sys.argv[1]):
        if l.startswith('page '): on=l.split(' ')[2] in ids
        if on: o.write(l)
PY
else cp "$P/pages.txt" "$R/"; fi
cp "$P/expect.tsv" "$R/"
for d in parent head; do
  if [ $d = parent ]; then D=$B; else D=$H; fi
  sed '/^\/\/\/ What the core does with every number/,$d' "$P/probe1729.rs" > "$D/$T"
  for n in old new; do
    (cd "$D/native/rust" && PAGES="$R/pages.txt" SHEET="$P/page.css" NUMBERS="$R/numbers.txt" NUM=$n OUT="$R/$d-$n.tsv" cargo test -q -p bake-core --test probe1729)
  done
done
if [ $# -gt 0 ]; then RES=$R python3 "$P/show.py" "$@"; else node "$P/compare.mjs" "$R" || true; fi
