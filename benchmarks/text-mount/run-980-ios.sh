#!/bin/zsh
# The iOS rows of #980 on the Mac mini, in `slot bench`. No build. The rules: README.md, "The plan for #980".
#   zsh benchmarks/text-mount/run-980-ios.sh trial|row <out> <results> <lanes>
# <out> holds the folders `base` and `980` of build.sh. <results> is a new folder. SIM is the booted simulator.
# <lanes> and the filled host-processes.txt beside this file stay on the machine.
# Exit 0: the control and the comparison are ok. 1: something is missing or broke off. 3: not quiet, another bench holds the merges, or a run is closed.
# 4: above 3 %, or the control cannot answer. 6: a process of ours is not on the list of own.py.
BASE=950271eff44ef7b5f4c1fb0a6ed564ad8626303b
HEAD_980=   # the final head of #980, filled in before the build
PAIRS=20    # fixed before the first run

here=${0:A:h}; bench=${here:h:h}/bench-mini
[[ ( $1 == trial || $1 == row ) && -n "$4" && -n "$SIM" ]] || { echo "usage: SIM=<id> run-980-ios.sh trial|row <out> <results> <lanes>"; exit 2; }
what=$1; out=${2:A}; results=${3:A}; export LANES=${4:A}
[[ -n $HEAD_980 ]] || { echo "NOT STARTED: HEAD_980 is not filled in"; exit 1; }
[[ "$(<$out/base/commit)" == $BASE && "$(<$out/980/commit)" == $HEAD_980 ]] || { echo "NOT STARTED: $out has builds of other commits"; exit 1; }
cmp $out/base/ios-screens.sha256 $out/980/ios-screens.sha256 || { echo "NOT STARTED: the first screens differ"; exit 1; }
grep -qv '^#' $here/host-processes.txt || { echo "NOT STARTED: host-processes.txt is not filled in"; exit 1; }
[[ ! -e $results ]] || { echo "NOT STARTED: $results is there; a run is not repeated in its folder"; exit 1; }
mkdir -p $results || exit 1
. $bench/hold-merges.sh

run() { /usr/bin/python3 $here/run.py "$@"; }
main_starts() {  # <folder>: 4 starts of `main` for each page. 4 is no fault here: two pairs are no control
  local code worst=0
  for kind texts in ios-scroll "wrapped fits address" ios-mount "wrapped fits"; do
    TEXT_KINDS=$texts run $kind control $out/base $out/base $1 2; code=$?
    (( code == 0 || code == 4 )) || worst=$code
  done
  return $worst
}
minutes=15; [[ $what == trial ]] && minutes=6   # estimated; the trial shows the time of a pair
{
  date -u
  /usr/bin/python3 $bench/cleaned.py wait $minutes
  hold_merges "#980, iOS, ends at about $(date -v+$((minutes + 1))M +%H:%M)" || exit 3
  node $bench/quiet.mjs || { echo "#980 NOT STARTED: not quiet"; exit 3; }
  # own.py is not in this branch: it is put beside cleaned.py on the machine. Without it nothing starts.
  /usr/bin/python3 $bench/own.py --sim $SIM || { echo "#980 NOT STARTED: own.py"; exit 6; }
  if [[ $what == trial ]]; then
    TEXT_KINDS=address run ios-mount control $out/base $out/base $results 2; code=$?
    (( code == 4 )) && code=0
    (( code == 0 )) && { main_starts $results/main; code=$?; }
  else
    TEXT_KINDS=address run ios-mount control $out/base $out/base $results $PAIRS; code=$?
    (( code == 0 )) && { TEXT_KINDS=address run ios-mount compare $out/base $out/980 $results $PAIRS; code=$?; }
    # The starts of `main` are for the calculated rows. They are taken whatever the answer above is.
    main_starts $results/main; starts=$?
    (( code == 0 )) && code=$starts
  fi
  date -u
  exit $code
} 2>&1 | tee $results/result.txt
exit $pipestatus[1]
