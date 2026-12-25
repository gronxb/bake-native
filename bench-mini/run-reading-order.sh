#!/bin/zsh
# The next part of #1028's ONE measurement, in `slot bench`: 300 pairs, about 6 minutes (an estimate). No build. Rules and limits: RULES.txt beside this file.
#   zsh bench-mini/run-reading-order.sh <out> <lanes>      <out> is the folder of build-reading-order.sh
# Exit 5: this part is done, call it again after a pause (README.md). 0: that was the last part, the last line is
# the answer (also "NOT PASSED" and "CANNOT ANSWER"). 3: not quiet, or another bench holds the merges: nothing ran, the earlier parts stay. 6: the same, own.py found a
# process of ours that is not on its list. cleaned.py may first wait for the owner's cleaning job, 35 minutes at most.
# 7: load ran beside a pair; no further part before Audit has decided (reading-order.mjs says how it goes on).
# <lanes> is the list of the lanes on this machine (beside.mjs); it and a filled host-processes.txt beside this file stay on the machine.
[[ -n "$2" ]] || { echo "usage: run-reading-order.sh <out> <lanes>"; exit 2; }
here=${0:A:h}; out=${1:A}; lanes=${2:A}
for f in $lanes $here/host-processes.txt $here/standing-services.txt; do [[ -s $f ]] || { echo "NOT STARTED: no ${f:t}"; exit 1; }; done
for f in before after mark; do [[ -x $out/$f ]] || { echo "NOT STARTED: no $out/$f"; exit 1; }; done
[[ ! -e $out/mark-rounds.json ]] || { echo "NOT STARTED: this folder already holds a measurement; its result counts"; exit 1; }
. $here/hold-merges.sh
{
  date -u
  /usr/bin/python3 $here/cleaned.py wait 10
  hold_merges "#1028, one part, ends at about $(date -v+11M +%H:%M)" || exit 3
  node $here/quiet.mjs || { echo "#1028 NOT STARTED: not quiet"; exit 3; }
  /usr/bin/python3 $here/own.py || { echo "#1028 NOT STARTED: own.py"; exit 6; }
  node $here/reading-order.mjs $out $lanes; code=$?
  date -u
  (( code == 0 || code == 5 || code == 7 )) || { echo "STOPPED: the script failed"; exit 1; }
  exit $code
} 2>&1 | tee -a $out/reading-order-result.txt
exit $pipestatus[1]
