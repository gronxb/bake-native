#!/usr/bin/env bash
# two2.sh <folder with new> <this folder>: two pages that the check misses. The ways, the names before and with the planted words, and the page.
. "$2/lib.sh"; export RV_FLEX=1 RV_DESC=1 RV_FORS=1
build new rv_ways ways
while read -r s a n way; do echo "### $s step $a element $n, $way"
  RV_CAL=ask RV_CALAT=$a RV_CALEL=$n RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^ASK\|^EV\|panicked"
  for rule in old field final; do echo "-- the row, rule $rule"; RV_RULE=$rule RV_NAMES=1 RV_CAL=reader RV_WAY=$way RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^WAY\|^CAL\|^LEFT\|^NAMES\|panicked"; done
  echo "-- the page"; RV_CAL= RV_STOP=$a RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -av "^running\|^$\|^test\|COUNT\|^O \|^V "
done <<< $'14341145 20 0 for\n14002060 25 6 aria-labelledby'
"$V/bin-ways" --ignored --exact rv_pair --nocapture 2>&1 | grep -a "^PAIR\|^test result\|panicked"
echo DONE
