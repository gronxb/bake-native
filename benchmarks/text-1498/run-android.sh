#!/bin/bash
# run-android.sh trial <builds> <results> <row>...            the trial. It writes how long a pair takes
# run-android.sh run <trial results> <builds> <results> <row>...   the pairs. It prints no time of a page: pairs.mjs judge does, with the words
# The Android rows of #1498, started on the Mac mini in `slot bench`. See README.md.
# SERIAL, API: the device, as `adb -s` on this machine sees it. Its emulator can run on another machine.
# WORDS: the file with the word about the machine of the emulator, see words.mjs. The start waits 10 minutes for a new "quiet".
# It takes the file that holds the merges, looks at this machine and at our processes, and gives the file back, also after an error.
# Exit: 0 done, 1 VOID: it broke off, 2 usage, 3 not quiet or the merges are held, 5 a run does not fit, 6 a process of ours is not on the list of own.py.
kit=$(cd "$(dirname "$0")" && pwd); host=$kit/../host-check
mode=${1-}; shift
case $mode in trial) export TRIAL= ;; run) export TRIAL=${1-}; shift ;; *) echo "usage: run-android.sh trial|run ..." >&2; exit 2 ;; esac
test $# -ge 3 && test -n "$SERIAL" && test -n "$API" && test -n "$WORDS" || { echo "a row, SERIAL, API or WORDS is missing" >&2; exit 2; }
test ! -e "$2" || { echo "NOT STARTED: $2 is there; a run is not repeated in its folder"; exit 1; }
minutes=$(node "$kit/pairs.mjs" minutes ${TRIAL:+"$TRIAL" "${@:3}"}); code=$?; test $code = 0 || { echo "NOT STARTED: $minutes"; exit $code; }
node "$kit/pairs.mjs" word || exit 3
. "$host/hold-merges.sh"
hold_merges "#1498, Android, ends at $(date -v+$((minutes + minutes / 20 * 10))M +%H:%M) at the latest" || exit 3
export UNTIL=$(($(date +%s) + minutes * 60)) HOLD=$hold HOLD_MINE="(bench-mini $$)"
node "$host/quiet.mjs" || { echo "NOT STARTED: this machine is not quiet"; exit 3; }
/usr/bin/python3 "$host/own.py" || exit 6
node "$kit/pairs.mjs" "$mode" android "$@"
