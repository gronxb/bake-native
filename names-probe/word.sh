#!/usr/bin/env bash
# word.sh <folder with new> <this folder>: the page where the planted word is also the real name, with that word and with another one.
. "$2/lib.sh"; export RV_FLEX=1 RV_DESC=1 RV_FORS=1
build new rv_ways ways
for w in XX QQ; do echo "### the planted word $w"; export RV_WORD=$w
  for c in "14341145 20 0 for" "14002060 25 6 aria-labelledby"; do read -r s a n way <<< "$c"; echo "-- $c"
    RV_RULE=final RV_CAL=reader RV_WAY=$way RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^WAY\|^CAL\|^LEFT\|panicked"
    RV_CAL=ask RV_CALAT=$a RV_CALEL=$n RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^ASK reader" | cut -c1-120; done; done
unset RV_WORD; "$V/bin-ways" --ignored --exact rv_pair --nocapture 2>&1 | grep -a "^PAIR\|^test result\|panicked"
echo DONE
