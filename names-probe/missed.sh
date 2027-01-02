#!/usr/bin/env bash
# missed.sh <folder with wip20, wip21, new> <this folder>: the cases that the calibrations by way missed, and the rule with a field in it.
. "$2/lib.sh"; S=5000000; export RV_FLEX=1 RV_DESC=1 RV_FORS=1
for t in wip20 wip21 new; do build $t rv_ways ways-$t; done
row() { # <tree> <rule> <reader|noentry> <way> <first seed> <rounds of each part>
  local n="$O/$1-$2-$3-$5"; for i in 0 1 2 3; do RV_RULE=$2 RV_CAL=$3 RV_WAY="$4" RV_FROM=$((S + $5 + i * 20000)) RV_ROUNDS=$6 "$V/bin-ways-$1" --nocapture > "$n-$i.txt" 2>&1 & done; wait
  echo "ROW $1, rule $2, $3, $4: found $(cat $n-?.txt | grep -ac '^CAL.*found'), MISSED $(cat $n-?.txt | grep -ac '^CAL.*MISSED'), no way: same $(cat $n-?.txt | grep -ac '^NOWAY.*same'), CHANGED OUTPUT $(cat $n-?.txt | grep -ac '^NOWAY.*CHANGED'), ended $(grep -al '^test result: ok' $n-?.txt | wc -l) of 4"; }
for t in wip20 wip21 new; do row $t old reader for 1300000 3000; row $t old reader "label around" 1400000 3000; for r in 1300000 1400000; do echo "$t $r: $(cat "$O/$t-old-reader-$r"-?.txt | grep -a MISSED | md5sum)"; done; done
one() { # <kind> <way> <seed> <step>: one case, on the three forms
  for t in wip20 wip21 new; do echo "-- $t"; RV_RULE=old RV_SHOW=1 RV_CAL=$1 RV_WAY="$2" RV_FROM=$3 RV_ROUNDS=1 "$V/bin-ways-$t" --nocapture 2>&1 | grep -a "^WAY $1 $3 $4 \|^NOWAY.* $4 .*CHANGED\|^EV\|^CAL" | cut -c1-700
    RV_CAL= RV_STOP=$4 RV_FROM=$3 RV_ROUNDS=1 "$V/bin-ways-$t" --nocapture > "$O/clean.txt" 2>&1; echo "without the planted words: wrong lines $(grep -ac '^W ' "$O/clean.txt"), looks $(grep -ao '"LOOKS": [0-9]*' "$O/clean.txt")"; done
  sed -n '/^TREE/,/^NEW/p' "$O/clean.txt" | cut -c1-330; }
echo "== the missed cases"
for r in 1300000 1400000; do w=for; [ $r = 1400000 ] && w="label around"; cat "$O/new-old-reader-$r"-?.txt | grep -a '^CAL.*MISSED' | while read -r _ _ s a _; do echo "### $w, seed $s, step $a"; one reader "$w" $s $a < /dev/null; done; done
echo "== the changed outputs without a way"
row new old noentry aria-labelledby 500000 20000; row new old noentry aria-describedby 600000 20000; row new old noentry aria-errormessage 700000 20000; row new old noentry for 800000 20000
for p in "500000 aria-labelledby" "600000 aria-describedby" "700000 aria-errormessage" "800000 for"; do set -- $p
  cat "$O/new-old-noentry-$1"-?.txt | grep -a '^NOWAY.*CHANGED' | while read -r _ _ s a n _; do echo "### $2, seed $s, step $a, element $n"
    for t in wip20 wip21 new; do RV_RULE=old RV_SHOW=1 RV_CAL=noentry RV_WAY=$2 RV_FROM=$s RV_ROUNDS=1 "$V/bin-ways-$t" --nocapture 2>&1 < /dev/null | grep -a -A8 "^NOWAY noentry $s $a $n CHANGED" | grep -a "^EV" | cut -c1-400 | sed "s/^/$t /"; done; done; done
echo "== the same seeds, the rule with the field"
row new field reader for 1300000 3000; row new field reader "label around" 1400000 3000; row new field reader aria-labelledby 1000000 3000
for p in "500000 aria-labelledby" "600000 aria-describedby" "700000 aria-errormessage" "800000 for"; do set -- $p; row new field noentry $2 $1 20000; done
cat "$O"/new-field-*.txt | grep -a "MISSED\|CHANGED\|^error\|panicked" | head -40; echo DONE
