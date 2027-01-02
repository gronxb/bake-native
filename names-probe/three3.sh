#!/usr/bin/env bash
# three3.sh <folder with new> <this folder>: three pages that the check still misses. The page, the names, and the names with the planted words.
. "$2/lib.sh"; export RV_FLEX=1 RV_DESC=1 RV_FORS=1 RV_RULE=field
build new rv_ways ways
while read -r s a n; do echo "### $s step $a element $n"
  RV_SHOW=1 RV_NAMES=1 RV_CAL=reader RV_WAY=aria-labelledby RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^WAY\|^EV\|^CAL\|^NAMES"
  echo "-- the page without the planted words"; RV_CAL= RV_STOP=$a RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -av "^running\|^$\|^test\|COUNT\|^O \|^V "
done <<< $'10041107 14 3\n10042964 19 2\n10061092 29 3'
echo DONE
