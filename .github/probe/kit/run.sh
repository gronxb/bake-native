#!/usr/bin/env bash
# run.sh <checkout> <before> <after> <out> [set...]: see README.md. SEED and JOBS from the environment.
set -euo pipefail
K=$(cd "$(dirname "$0")" && pwd); R=$(cd "$1" && pwd); A=$2; B=$3; mkdir -p "$4/sets"; O=$(cd "$4" && pwd); shift 4
export PW="${PW:-$R/tests/e2e/package.json}" OUT="$O/sets" CARGO_INCREMENTAL=0; J=${JOBS:-4}
SETS=${*:-gw ge mg gb gs ag gz gy mz ns ra pp px ep charts charts-text charts-random charts-edges charts-map charts-limits}
for p in gw ge_mg gb_gs ag gz mz gy ns ra_pp_px ep charts charts_text charts_random edges edge_map limits; do python3 "$K/pages/$p.py" > /dev/null; done
# The seeded set has another name.
[ ! -e "$O/sets/charts-edges-${SEED:-}.json" ] || mv "$O/sets/charts-edges-$SEED.json" "$O/sets/charts-edges.json"
quiet() { "$@" > "$O/last.txt" 2>&1 || { tail -60 "$O/last.txt"; exit 1; }; }
for s in $SETS; do case $s in charts*) for w in $(python3 -c "import json;print(*sorted({p['w'] for p in json.load(open('$O/sets/$s.json'))}))"); do echo "$K/ref-charts.mjs $w $O/sets/$s.json $O/ref-$s"; done;; *) for ((i = 0; i < J; i++)); do echo "$K/ref.mjs $O/sets $O $s $i $J"; done;; esac; done | xargs -P "$J" -L 1 node
cd "$R"; s="$(git status --porcelain)"; test -z "$s" || { echo "STOPPED: the checkout has changes:"; echo "$s"; exit 1; }; T=native/rust/crates/bake-core/tests; trap 'rm -f "$R/$T/zz_pages.rs" "$R/$T/zz_charts.rs"' EXIT
for v in "before $A" "after $B"; do read -r n c <<< "$v"; git checkout -q --detach "$c"; echo "$n $(git rev-parse HEAD 'HEAD^{tree}' | xargs)"; cp "$K/zz_pages.rs" "$K/zz_charts.rs" $T/
  cargo test --locked --no-run --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --test zz_pages --test zz_charts
  for s in $SETS; do case $s in charts*) P="$O/sets/$s.json" OUT="$O/$n-$s.tsv" quiet cargo test -q --locked --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --test zz_charts;; *) P="$O/sets" OUT="$O" SIDE=$n SET=$s quiet cargo test -q --locked --manifest-path native/rust/Cargo.toml -p bake-core --features url-ffi --test zz_pages; mv "$O/core-$s-$n.tsv" "$O/$n-$s.tsv";; esac; done; rm $T/zz_pages.rs $T/zz_charts.rs; done
python3 "$K/compare.py" "$O"
