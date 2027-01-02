#!/usr/bin/env bash
# gone.sh <folder with par and head> <this folder> <mode> <first seed of the mode>: the pages of one mode of `pages`, on both commits.
. "$2/lib.sh"; export MODE=$3; for t in par head; do build $t rv_gen gen-$t; done; N="$V/gone"; mkdir -p "$N"
for t in head par; do for x in 0 1; do RV_NEWPAGES="$N/1-$t-$3-$x.tsv" RV_APP=1 RV_TURN=1 RV_GEN=$3 RV_FLEX=$x RV_FROM=$((5000000+$4+x*10000)) RV_ROUNDS=1500 "$V/bin-gen-$t" --nocapture > "$N/$t-$x.log" 2>&1 & done; done; wait
echo "programs that ended: $(grep -al '^test result: ok' "$N"/*.log | wc -l) of 4"; [ "$(grep -al '^test result: ok' "$N"/*.log | wc -l)" = 4 ] || exit 1
node --max-old-space-size=6000 "$H/gone.mjs" "$N"
