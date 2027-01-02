set -eu; P=$W/mine/probe; export RV_REFUSED=$P/refused.txt
for d in head parent; do bash $P/build.sh $d "--profile unit-perf" rv_mine & done; wait
timeout 1200 python3 -u $P/last.py $P $T/rv_mine-head $T/rv_mine-parent $L
