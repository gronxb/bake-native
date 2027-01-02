#!/usr/bin/env bash
# fieldold.sh <folder with new> <this folder>: the same on the seeds of the run before. The long rows look only at the pages that were open there.
. "$2/lib.sh"; export RV_FLEX=1 RV_DESC=1 RV_FORS=1 RV_WHY=1; S=${SEEDS:?}; echo "seeds from $S on"
build new rv_ways ways
row() { # <reader|noentry> <way> <first seed> <rounds of each part>
  for rule in old field; do for i in 0 1 2 3; do RV_RULE=$rule RV_CAL=$1 RV_WAY="$2" RV_FROM=$((S + $3 + i * 20000)) RV_ROUNDS=$4 "$V/bin-ways" --nocapture > "$O/$rule-$1-$3-$i.txt" 2>&1 & done; wait; done
  python3 -I "$H/fieldrule.py" "$1" "$2" "$O" "$3"; verdict "$1 $2, at least 30 found and 0 missed" $?;
  python3 -I "$H/why.py" "$1" "$2" "$O/old-$1-$3-"?.txt; verdict "$1 $2, each old found that goes has a way" $?; }
row reader aria-labelledby 1000000 3000; row reader for 1300000 3000; row reader "label around" 1400000 3000; row reader aria-describedby 1100000 3000; row reader aria-errormessage 1200000 3000
echo "== the pages of the long rows"; for p in "aria-labelledby 9505187 29 1" "aria-labelledby 9532476 29 1" "for 9803859 23 2" "for 9811061 28 4" "for 9813138 22 5" "for 9823876 29 2" "for 9828143 23 5" "for 9833088 20 2" "for 9834005 23 3" "for 9852952 23 2" "for 9857014 29 4" "for 9863101 27 2" "for 9864407 22 2" "for 9877074 26 3"; do set -- $p
  echo "## $p"; for rule in old field; do RV_RULE=$rule RV_CAL=noentry RV_WAY=$1 RV_FROM=$2 RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^WHY $2 $3 $4 \|^NOWAY noentry $2 $3 $4 \|^WAY noentry $2 $3 $4 \|^CAL noentry $2 $3 $4 " | sed "s/^/$rule: /"; done; done
echo DONE; exit $FAIL
