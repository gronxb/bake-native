#!/usr/bin/env bash
# two4.sh <folder with new> <this folder>: two cases of the old seeds with the final rule, one by one, with both planted words, and the pages.
. "$2/lib.sh"; export RV_FLEX=1 RV_DESC=1 RV_FORS=1
build new rv_ways ways
while read -r s a n kind way; do echo "### $s step $a element $n, $kind $way"
  for w in XX QQ; do export RV_WORD=$w; echo "-- planted $w"; for rule in field final; do echo "rule $rule"; RV_RULE=$rule RV_CAL=$kind RV_WAY=$way RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^WAY\|^NOWAY\|^CAL\|^LEFT\|^GUARD"; done; done
  RV_CAL=ask RV_CALAT=$a RV_CALEL=$n RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^ASK\|^EV\|^GUARD\|panicked"; unset RV_WORD
  echo "-- the page"; RV_CAL= RV_STOP=$a RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | sed -n '/^TREE/,/^NEW/p'
done <<< $'6000538 21 4 reader aria-labelledby\n5705134 29 5 noentry aria-errormessage\n9505187 29 1 noentry aria-labelledby\n9532476 29 1 noentry aria-labelledby'
echo DONE
