#!/bin/zsh
# #1028's ONE measurement, in `slot bench`. No build. Rules and limits: RULES.txt beside this file.
#   zsh bench-mini/run-reading-order.sh <out>      <out> is the folder of build-reading-order.sh
# Exit 0: it ran, the last line is the answer (also "NOT PASSED" and "CANNOT ANSWER"). 3: not quiet, nothing ran.
[[ -n "$1" ]] || { echo "usage: run-reading-order.sh <out>"; exit 2; }
here=${0:A:h}; out=${1:A}
for f in before after mark; do [[ -x $out/$f ]] || { echo "NOT STARTED: no $out/$f"; exit 1; }; done
[[ ! -e $out/mark-rounds.json ]] || { echo "NOT STARTED: this folder already holds a measurement; its result counts"; exit 1; }
{
  date -u
  node $here/quiet.mjs || { echo "#1028 NOT STARTED: not quiet"; exit 3; }
  node $here/reading-order.mjs $out || { echo "STOPPED: the script failed"; exit 1; }
  date -u
} 2>&1 | tee -a $out/reading-order-result.txt
exit $pipestatus[1]
