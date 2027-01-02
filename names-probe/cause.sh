#!/usr/bin/env bash
# cause.sh <folder with par and head> <this folder>: small pages for two causes, on main and here. Then the states of 6503786.
. "$2/lib.sh"; for t in par head; do build $t rv_cause cause-$t; build $t rv_gen $t; done
for t in par head; do echo "## $t"; "$V/bin-cause-$t" --nocapture 2>&1 | grep -a "^CAUSE\|^VALUE\|^test result\|panicked" || { FAIL=1; }; done
S=3,4,5,6,7,9,10,11,12,13,16,18,19,20,21,22,23,25,26,27
for t in par head; do for a in 27 28 29; do echo "## $t, 6503786 at step $a"; RV_TURN=1 RV_GEN=class RV_APP=1 RV_FLEX=0 RV_FROM=6503786 RV_ROUNDS=1 RV_STOP=$a RV_OPS=1 "$V/bin-$t" --nocapture 2>&1 | grep -a "^OP 2[6-9]\|^ *#\|^TREE\|^NEW\|W 6503786" | cut -c1-330; done; done
echo DONE; exit $FAIL
