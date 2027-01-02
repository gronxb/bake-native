#!/usr/bin/env bash
# lines.sh <folder with par and head> <this folder> <row>: the wrong lines of the random rounds, one by one. The same seeds as the run.
. "$2/lib.sh"; build par rv_gen par; build head rv_gen head; EACH=2500
case $3 in 1) M=$'class 1500000\non 1700000';; 2) M=$'show 1900000\nfield 2000000';; *) exit 1;; esac
for a in 1 0; do while read -r m f; do for x in 0 1; do for i in 0 1 2 3; do many
  RV_TURN=1 RV_GEN=$m RV_APP=$a RV_FLEX=$x RV_FROM=$((SEEDS + f + x * 10000 + i * EACH)) RV_ROUNDS=$EACH "$V/bin-head" --nocapture > "$O/l-$m-$a-$x-$i.txt" 2>&1 &
done; done; done <<< "$M"; done; wait
for a in 1 0; do while read -r m f; do echo "ended $(cat "$O/l-$m-$a-"*.txt | grep -ac '^test result: ok') of 8"; python3 -I "$H/lines.py" "$V/bin-head" "$V/bin-par" $m $a "$O" < /dev/null; done <<< "$M"; done
echo DONE
