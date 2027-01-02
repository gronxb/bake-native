#!/usr/bin/env bash
# newpages.sh <folder with gen-par and gen-head> <this folder>: a new page of the same content on both commits, after each look of the random rounds.
set -eu; V=$1 H=$2 O=$1/new; mkdir -p "$O"; export RUST_BACKTRACE=0
many() { while [ "$(jobs -rp | wc -l)" -ge "$(nproc)" ]; do wait -n; done; }
for a in 1 0; do for t in head par; do while read -r g f; do for x in 0 1; do many
  RV_NEWPAGES="$O/$a-$t-$g-$x.tsv" RV_APP=$a RV_TURN=1 RV_GEN=$g RV_FLEX=$x RV_FROM=$((f+x*10000)) RV_ROUNDS=${ROUNDS:-1500} "$V/gen-$t" --nocapture > "$O/$a-$t-$g-$x.log" 2>&1 & done; done <<< $'pend 1800000\nclass 1500000\non 1700000\nshow 1900000'; done; done; wait
echo "programs that ended: $(grep -al '^test result: ok' "$O"/*.log | wc -l) of 32, lines $(cat "$O"/*.tsv | wc -l), $(du -sh "$O" | cut -f1)"; [ "$(grep -al '^test result: ok' "$O"/*.log | wc -l)" = 32 ]
node --max-old-space-size=6000 "$H/newpages.mjs" "$O"
