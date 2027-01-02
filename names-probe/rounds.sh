#!/usr/bin/env bash
# rounds.sh <folder with `par` and `head`> <this folder>: the same random pages on both commits, complete runs only. The criteria were written before the run.
. "$2/lib.sh"; EACH=${EACH:-2500}; echo "seeds from ${SEEDS:-0} on"
build par rv_gen par; build head rv_gen head; sha256sum "$V"/bin-*
MODES=$'same 0\nturn 400000\nclass 1500000\non 1700000\npend 1800000\nshow 1900000\nfield 2000000'
for a in 1 0; do for t in head par; do while read -r m f; do for x in 0 1; do for i in 0 1 2 3; do many
  case $m in same) e=(A=1);; turn) e=(RV_TURN=1);; *) e=(RV_TURN=1 RV_GEN=$m);; esac
  case $m in same) from=0;; turn) from=$((f + x * 50000));; *) from=$((f + x * 10000));; esac
  env "${e[@]}" RV_APP=$a RV_FLEX=$x RV_FROM=$((${SEEDS:-0} + from + i * EACH)) RV_ROUNDS=$EACH "$V/bin-$t" --nocapture > "$O/part-$a-$t-$m-$x-$i.txt" 2>&1 &
done; done; done <<< "$MODES"; done; done; wait
for a in 1 0; do for t in head par; do for m in same turn class on pend show field; do for x in 0 1; do cat "$O/part-$a-$t-$m-$x-"?.txt > "$O/$a-$t-$m-$x.txt"; done; done; done; done
python3 -I "$H/rounds.py" "$O" same,turn,class,on,pend,show,field $((EACH * 8)); verdict "0 wrong lines, 0 panics, 0 broken marks on the change" $?
for a in 1 0; do for m in same turn class on pend show field; do echo "-- places, $m, app=$a"; python3 -I "$H/places.py" "$O/part-$a-head-$m-" "$O/part-$a-par-$m-"; verdict "places $m app=$a" $?; done; done
echo "-- ids on generated boxes: each look-up against a search of the page"
for x in 0 1; do for i in 0 1 2 3; do many; RV_TURN=1 RV_GEN=ids RV_FLEX=$x RV_FROM=$((${SEEDS:-0} + 1600000 + x * 10000 + i * EACH)) RV_ROUNDS=$EACH "$V/bin-head" --nocapture > "$O/ids-$x-$i.txt" 2>&1 & done; done; wait
n=$(cat "$O"/ids-*.txt | grep -ac '^PANIC'); e=$(grep -al '^test result: ok' "$O"/ids-*.txt | wc -l); echo "ended $e of 8, panics $n, $(cat "$O"/ids-*.txt | grep -ao '"GEN id on a box": [0-9]*' | awk '{t+=$NF}END{print t}') ids set"; [ "$e" -eq 8 ] && [ "$n" = 0 ]; verdict "ids" $?
echo "-- planted: a text with a for asks for no layout. places.py must see it"
(cd "$V/head"; python3 -I "$H/mut4.py" label-no-layout) && build head rv_gen plant || exit 1; git -C "$V/head" checkout -q -- .
for x in 0 1; do for i in 0 1 2 3; do many; RV_APP=0 RV_FLEX=$x RV_FROM=$((${SEEDS:-0} + i * EACH)) RV_ROUNDS=$EACH "$V/bin-plant" --nocapture > "$O/plant-$x-$i.txt" 2>&1 & done; done; wait
python3 -I "$H/places.py" "$O/plant-" "$O/part-0-par-same-"; [ $? = 1 ] && [ "$(grep -al '^test result: ok' "$O"/plant-*.txt | wc -l)" -eq 8 ]; verdict "the planted fault is found" $?
git -C "$V/head" status --short; echo DONE; exit $FAIL
