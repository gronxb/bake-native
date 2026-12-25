#!/bin/zsh
# #1019's last timed row, reorder with octane, in `slot bench`. No build. Rules and limits: RULES.txt beside this file.
#   zsh bench-mini/run-list-order.sh <out> <lanes>         <out> is the folder of build-list-order.sh
# The scroll and the Tab rows ran on the PC on 25 December 2026 and count; they do not run again.
# On the Mac mini the other three rows gave their answer at 19:19 and count too. This one was closed without a number; Audit lets it run once more, alone.
# Exit 0: all rows ran, the verdicts are in them. 3: not quiet, or another bench holds the merges: nothing ran. 6: own.py found a process
# of ours that is not on its list, nothing ran. 1: it stopped before its last row.
# <lanes> is the list of the lanes on this machine (beside.mjs); it and a filled host-processes.txt beside this file stay on the machine.
[[ -n "$2" ]] || { echo "usage: run-list-order.sh <out> <lanes>"; exit 2; }
here=${0:A:h}; out=${1:A}; lanes=${2:A}
for f in $lanes $here/host-processes.txt $here/standing-services.txt; do [[ -s $f ]] || { echo "NOT STARTED: no ${f:t}"; exit 1; }; done
for f in base/react base/octane head/react head/octane; do
  [[ -f $out/apps/$f/index.html ]] || { echo "NOT STARTED: no app $f"; exit 1; }
done
[[ ! -e $out/save ]] || { echo "NOT STARTED: this folder already holds a measurement; its result counts"; exit 1; }
. $here/hold-merges.sh
cd $here/..
{
  date -u
  /usr/bin/python3 bench-mini/cleaned.py wait 7
  hold_merges "#1019, octane reorder, ends at about $(date -v+7M +%H:%M)" || exit 3
  node bench-mini/quiet.mjs || { echo "#1019 NOT STARTED: not quiet"; exit 3; }
  /usr/bin/python3 bench-mini/own.py || { echo "#1019 NOT STARTED: own.py"; exit 6; }
  mkdir $out/save
  node tests/e2e/list-order/time.ts --apps $out/apps --save $out/save --renderer octane --only reorder --lanes $lanes; date -u
  # Every row is there: a run that broke off is not a result.
  for row in octane-reorder; do
    [[ -s $out/save/$row.json ]] || { echo "INCOMPLETE ROW: $row"; exit 1; }
  done
  echo "ALL ROWS COMPLETE"
} 2>&1 | tee -a $out/list-order-result.txt
exit $pipestatus[1]
