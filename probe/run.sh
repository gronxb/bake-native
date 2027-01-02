set -eu; P=$W/mine/probe
for d in main old new; do bash $P/build.sh $d "--profile unit-perf" rv_mine rv_hand2 rv_crash & done; wait
for d in main old new; do "$T/rv_hand2-$d" --nocapture > "$L/hand-$d.txt" 2>&1 || true; echo "HAND $d right $(grep -c '| right |' $L/hand-$d.txt) wrong $(grep -c '| WRONG |' $L/hand-$d.txt)"; "$T/rv_crash-$d" --nocapture 2>&1 | grep -v "^$" | head -5 || true; echo "CRASH $d ended"; done
grep "| WRONG |" $L/hand-new.txt | head -20 || true
for d in old new; do echo "######## $d against main"; timeout 900 python3 $P/debug.py "$L" "$T/rv_mine-$d" "$T/rv_mine-main"; done
