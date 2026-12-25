#!/bin/zsh
# The next part of #1028's ONE measurement, in `slot bench`: 15 minutes at most. No build. Rules and limits: RULES.txt beside this file.
#   zsh bench-mini/run-reading-order.sh <out>      <out> is the folder of build-reading-order.sh
# Exit 5: this part is done, call it again after a pause (README.md). 0: that was the last part, the last line is
# the answer (also "NOT PASSED" and "CANNOT ANSWER"). 3: not quiet, nothing ran, the earlier parts stay. 6: the same, own.py found a
# process of ours that is not on its list. cleaned.py may first wait for the owner's cleaning job, 35 minutes at most.
# The shared code for marked pairs and for our processes between the pairs is not in this folder yet (RULES.txt). Take this line out with it.
echo "#1028 NOT STARTED: the shared code for marked pairs is missing"; exit 1
[[ -n "$1" ]] || { echo "usage: run-reading-order.sh <out>"; exit 2; }
here=${0:A:h}; out=${1:A}
for f in before after mark; do [[ -x $out/$f ]] || { echo "NOT STARTED: no $out/$f"; exit 1; }; done
[[ ! -e $out/mark-rounds.json ]] || { echo "NOT STARTED: this folder already holds a measurement; its result counts"; exit 1; }
{
  date -u
  /usr/bin/python3 $here/cleaned.py wait 16
  node $here/quiet.mjs || { echo "#1028 NOT STARTED: not quiet"; exit 3; }
  /usr/bin/python3 $here/own.py || { echo "#1028 NOT STARTED: own.py"; exit 6; }
  node $here/reading-order.mjs $out; code=$?
  date -u
  (( code == 0 || code == 5 )) || { echo "STOPPED: the script failed"; exit 1; }
  exit $code
} 2>&1 | tee -a $out/reading-order-result.txt
exit $pipestatus[1]
