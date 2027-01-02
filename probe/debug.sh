set -eu; P=$W/mine/probe
for d in head parent; do bash $P/build.sh $d "--profile unit-perf" rv_mine & done; wait; ! cmp -s "$T/rv_mine-head" "$T/rv_mine-parent"
timeout 1500 python3 $P/debug.py "$L" "$T/rv_mine-head" "$T/rv_mine-parent"
