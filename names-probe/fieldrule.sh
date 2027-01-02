#!/usr/bin/env bash
# fieldrule.sh <folder with new> <this folder> <row>: the calibrations by way, with the field in the rule and without it, on the same new seeds.
. "$2/lib.sh"; export RV_FLEX=1 RV_DESC=1 RV_FORS=1 RV_WHY=1; S=${SEEDS:?}; echo "seeds from $S on"
build new rv_ways ways
row() { # <reader|noentry> <way> <first seed> <rounds of each part>
  for rule in old field; do for i in 0 1 2 3; do RV_RULE=$rule RV_CAL=$1 RV_WAY="$2" RV_FROM=$((S + $3 + i * 20000)) RV_ROUNDS=$4 "$V/bin-ways" --nocapture > "$O/$rule-$1-$3-$i.txt" 2>&1 & done; wait; done
  python3 -I "$H/fieldrule.py" "$1" "$2" "$O" "$3"; verdict "$1 $2, at least 30 found and 0 missed" $?;
  python3 -I "$H/why.py" "$1" "$2" "$O/old-$1-$3-"?.txt; verdict "$1 $2, each old found that goes has a way" $?; }
case $3 in
  1) row noentry aria-labelledby 500000 20000; row reader aria-labelledby 1000000 3000;;
  2) row noentry aria-describedby 600000 20000; row reader aria-describedby 1100000 3000;;
  3) row noentry aria-errormessage 700000 20000; row reader aria-errormessage 1200000 3000;;
  4) row noentry for 800000 20000; row reader for 1300000 3000; row reader "label around" 1400000 3000;;
  *) exit 1;;
esac
echo DONE; exit $FAIL
