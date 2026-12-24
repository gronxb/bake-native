#!/bin/zsh
# The first mount row of #1060 at the repaired core, in `slot bench`. No build. Rules and limits: RULES.txt beside this file.
#   zsh bench-mini/run-first-mount.sh <out>/mount      <out> is the folder of build-device-lengths.sh
# Exit 0: it ran, the last line is the answer (also "NOT PASSED" and "CANNOT ANSWER"). 3: not quiet, nothing ran.
[[ -n "$1" ]] || { echo "usage: run-first-mount.sh <out>/mount"; exit 2; }
here=${0:A:h}; out=${1:A}
for f in old new; do [[ -x $out/$f ]] || { echo "NOT STARTED: no $out/$f"; exit 1; }; done
[[ ! -e $out/first-mount-pairs.json ]] || { echo "NOT STARTED: this folder already holds a measurement; its result counts"; exit 1; }
{
  date -u
  node $here/quiet.mjs || { echo "#1060 NOT STARTED: not quiet"; exit 3; }
  node $here/first-mount.mjs $out || { echo "STOPPED: the script failed"; exit 1; }
  date -u
} 2>&1 | tee -a $out/first-mount-result.txt
exit $pipestatus[1]
