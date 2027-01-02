#!/usr/bin/env bash
# each.sh <folder with par and head> <this folder>: page 6503786 after each commit, on main and here.
. "$2/lib.sh"; for t in par head; do build $t rv_each each-$t; echo "## $t"; RV_TURN=1 RV_GEN=class RV_APP=1 RV_FLEX=0 RV_FROM=6503786 RV_ROUNDS=1 RV_EACH=1 RV_OPS=1 "$V/bin-each-$t" --nocapture 2>&1 | grep -a "^OP\|^AT\|^ *#\|W 6503786" | cut -c1-300; done
echo DONE; exit $FAIL
