#!/usr/bin/env bash
# fieldrule.sh <folder with new> <this folder> <row>: the calibrations by way, by the old rule and by the final one, on the same new seeds.
. "$2/lib.sh"; export RV_FLEX=1 RV_DESC=1 RV_FORS=1 RV_WHY=1; S=${SEEDS:?}; echo "seeds from $S on"
build new rv_ways ways
row() { # <reader|noentry> <way> <first seed> <rounds of each part>
  for rule in old final; do for i in 0 1 2 3; do RV_RULE=$rule RV_CAL=$1 RV_WAY="$2" RV_FROM=$((S + $3 + i * 20000)) RV_ROUNDS=$4 "$V/bin-ways" --nocapture > "$O/$rule-$1-$3-$i.txt" 2>&1 & done; wait; done
  cat "$O/"{old,final}-"$1-$3"-?.txt | grep -a -A 30 "^GUARD" | head -60; echo "GUARDED, looks in each part: $(grep -aoh '"GUARDED": [0-9]*' "$O/"{old,final}-"$1-$3"-?.txt | tr '\n' ' ')"
  python3 -I "$H/fieldrule.py" "$1" "$2" "$O" "$3"; verdict "$1 $2, at least 30 found and 0 missed" $?;
  python3 -I "$H/why.py" "$1" "$2" "$O/old-$1-$3-"?.txt; verdict "$1 $2, each old found that goes has a way" $?; }
case $3 in
  1) "$V/bin-ways" --ignored --exact rv_pair --nocapture 2>&1 | grep -a "^PAIR\|^test result\|panicked"; verdict "the smallest pages say what Chromium says" ${PIPESTATUS[0]}
     echo "### the page where XX is the real name: the guard must stop it with XX, and with QQ the check must find it"
     RV_WORD=XX RV_RULE=final RV_CAL=reader RV_WAY=for RV_FROM=14341145 RV_ROUNDS=1 "$V/bin-ways" --nocapture > "$O/guard.txt" 2>&1; g=$?; grep -a -A 12 "^GUARD" "$O/guard.txt"; [ $g != 0 ] && grep -aq "^GUARD 14341145 " "$O/guard.txt"; verdict "the guard stops a page that has the planted word" $?
     RV_RULE=final RV_CAL=reader RV_WAY=for RV_FROM=14341145 RV_ROUNDS=1 "$V/bin-ways" --nocapture > "$O/found.txt" 2>&1; grep -a "^WAY\|^CAL\|panicked" "$O/found.txt"; grep -aq "^CAL reader 14341145 .* found" "$O/found.txt"; verdict "14341145 with QQ is found" $?
     for c in "9505187 29 1 noentry" "9532476 29 1 noentry" "14002060 25 6 reader"; do read -r s a n kind <<< "$c"; echo "### $c"
       RV_CAL=ask RV_CALAT=$a RV_CALEL=$n RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^ASK\|^EV\|panicked"
       for rule in old field final; do echo "-- the row, rule $rule"; RV_RULE=$rule RV_CAL=$kind RV_WAY=aria-labelledby RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -a "^WAY\|^NOWAY\|^CAL\|^LEFT\|panicked"; done
       echo "-- the page"; RV_CAL= RV_STOP=$a RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways" --nocapture 2>&1 | grep -av "^running\|^$\|^test\|COUNT\|^O \|^V "; done
     row noentry aria-labelledby 500000 20000; row reader aria-labelledby 1000000 3000;;
  2) row noentry aria-describedby 600000 20000; row reader aria-describedby 1100000 3000;;
  3) row noentry aria-errormessage 700000 20000; row reader aria-errormessage 1200000 3000;;
  4) row noentry for 800000 20000; row reader for 1300000 3000; row reader "label around" 1400000 3000;;
  *) exit 1;;
esac
echo DONE; exit $FAIL
