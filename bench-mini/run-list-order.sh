#!/bin/zsh
# #1019's last timed rows, reorder and scrollend, in `slot bench`. No build. Rules and limits: RULES.txt beside this file.
#   zsh bench-mini/run-list-order.sh <out>         <out> is the folder of build-list-order.sh
# The scroll and the Tab rows ran on the PC on 25 December 2026 and count; they do not run again.
# Exit 0: all rows ran, the verdicts are in them. 3: not quiet, nothing ran. 6: own.py found a process
# of ours that is not on its list, nothing ran. 1: it stopped before its last row.
# The shared code for marked pairs and for our processes between the pairs is not in this folder yet (RULES.txt). Take this line out with it.
echo "#1019 NOT STARTED: the shared code for marked pairs is missing"; exit 1
[[ -n "$1" ]] || { echo "usage: run-list-order.sh <out>"; exit 2; }
here=${0:A:h}; out=${1:A}
for f in base/react base/octane head/react head/octane; do
  [[ -f $out/apps/$f/index.html ]] || { echo "NOT STARTED: no app $f"; exit 1; }
done
[[ ! -e $out/save ]] || { echo "NOT STARTED: this folder already holds a measurement; its result counts"; exit 1; }
cd $here/..
{
  date -u
  /usr/bin/python3 bench-mini/cleaned.py wait 5
  node bench-mini/quiet.mjs || { echo "#1019 NOT STARTED: not quiet"; exit 3; }
  /usr/bin/python3 bench-mini/own.py || { echo "#1019 NOT STARTED: own.py"; exit 6; }
  mkdir $out/save
  node tests/e2e/list-order/time.ts --apps $out/apps --save $out/save --only reorder,scrollend; date -u
  # Every row is there: a run that broke off is not a result.
  for row in react-reorder octane-reorder react-scrollend octane-scrollend; do
    [[ -s $out/save/$row.json ]] || { echo "INCOMPLETE ROW: $row"; exit 1; }
  done
  echo "ALL ROWS COMPLETE"
} 2>&1 | tee -a $out/list-order-result.txt
exit $pipestatus[1]
