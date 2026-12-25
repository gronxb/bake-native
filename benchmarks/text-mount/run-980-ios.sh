#!/bin/zsh
# The iOS rows of #980 on the Mac mini, in `slot bench`. No build. The rules: README.md, "The plan for #980".
#   zsh benchmarks/text-mount/run-980-ios.sh trial|row <out> <results> <lanes>
# <out> holds the folders `base` and `980` of build.sh. <results> is a new folder. SIM is the booted simulator.
# <lanes>, the filled host-processes.txt beside this file and the three lists in ~/.bench-host stay on the machine.
# Exit 0: the control and the comparison are ok. 1: something is missing or broke off. 3: not quiet, another bench holds the merges, or a run is closed.
# 4: above 3 %, or the control cannot answer. 6: a process of ours is not on the list of own.py.
BASE=7c69509a987ac8d90cf1c8e23f4c7b1666e22644
HEAD_980=fc03aa884aacc5d62a562881289e1e07aae9e84f
PAIRS=20    # fixed before the first run

here=${0:A:h}; bench=${here:h:h}/bench-mini
[[ ( $1 == trial || $1 == row ) && -n "$4" && -n "$SIM" ]] || { echo "usage: SIM=<id> run-980-ios.sh trial|row <out> <results> <lanes>"; exit 2; }
what=$1; out=${2:A}; results=${3:A}; export LANES=${4:A}
[[ -n $HEAD_980 ]] || { echo "NOT STARTED: HEAD_980 is not filled in"; exit 1; }
[[ "$(<$out/base/commit)" == $BASE && "$(<$out/980/commit)" == $HEAD_980 ]] || { echo "NOT STARTED: $out has builds of other commits"; exit 1; }
cmp $out/base/ios-screens.sha256 $out/980/ios-screens.sha256 || { echo "NOT STARTED: the first screens differ"; exit 1; }
grep -qv '^#' $here/host-processes.txt || { echo "NOT STARTED: host-processes.txt is not filled in"; exit 1; }
[[ ! -e $results ]] || { echo "NOT STARTED: $results is there; a run is not repeated in its folder"; exit 1; }
umask 077   # a state names the program that started a mark
mkdir -p $results || exit 1
. $bench/hold-merges.sh

run() { /usr/bin/python3 $here/run.py "$@"; }
main_starts() {  # <folder>: 8 starts of `main` for each page. A marked one does not count, and 4 have to stay
  local code worst=0
  for kind texts in ios-scroll "wrapped fits address" ios-mount "wrapped fits"; do
    (( $(date +%s) < UNTIL )) || { echo "STOPPED: the time is over, no starts of $kind"; return 1; }
    TEXT_KINDS=$texts run $kind starts $out/base $out/base $1 8; code=$?
    (( code == 0 )) || worst=$code
  done
  return $worst
}
# Planned: 15 and 8 minutes by estimate, and 25 % more. The trial shows the time of a pair. At `most` the run stops itself, without a result.
minutes=19 most=24; [[ $what == trial ]] && minutes=10 most=13
{
  date -u
  /usr/bin/python3 $bench/cleaned.py wait $minutes
  hold_merges "#980, iOS, ends at about $(date -v+${minutes}M +%H:%M), at ${most} minutes at the latest" || exit 3
  export UNTIL=$(( $(date +%s) + most * 60 ))
  node $bench/quiet.mjs || { echo "#980 NOT STARTED: not quiet"; exit 3; }
  # Which local lists of the owner's programs this result used: their SHA-256 only, never a line of them.
  for list in owner-programs quiet-exceptions standing-services; do
    sum=$(shasum -a 256 ~/.bench-host/$list.txt 2>/dev/null | cut -c1-64)
    [[ -n $sum ]] || { echo "#980 NOT STARTED: ~/.bench-host/$list.txt is missing"; exit 1; }
    echo "$list $sum"
  done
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
