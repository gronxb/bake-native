#!/bin/bash
# The timed row of #620, inside `slot bench`. SIM: the simulator's id. ROW: the folder with the bundle and `sessions.tsv`. Builds nothing.
# Nobody answers a dialog, no other device is booted. A row that was cut off counts as not run.
here=$(cd "$(dirname "$0")" && pwd)
# The path of the cleaning log stands in no branch: it is the first argument, or the first line of a file on the machine.
log=${1:-$(head -1 ~/.bench-host/cleaning-log 2>/dev/null)}
[ -f "$log" ] || { echo "NOT RUN: the path of the cleaning log is not known"; exit 1; }
last() { stat -f %m "$log"; }
[ -f "$ROW/built" ] || { echo "NOT RUN: no bundle"; exit 1; }
for lane in d399 80dc 1543 8e90 07f5 c7cd; do grep -q "^$lane	" "$ROW/sessions.tsv" || { echo "NOT RUN: $lane has not answered"; exit 1; }; done
# The owner's cleaning job runs every 30 minutes and writes its log at its end. The row begins in the first 18 minutes after that, or
# waits once, 13 minutes at most.
age=$(( $(date +%s) - $(last) ))
[ $age -le 1080 ] || [ $age -ge 1860 ] || sleep $((1860 - age))
# The job before this one ended a moment ago, and its lane may still write that down: begin when no session file changed for 90 s.
newest() { cut -f2 "$ROW/sessions.tsv" | while read -r file; do stat -f %m "$file" || echo 9999999999; done | sort -n | tail -1; }
for try in $(seq 20); do [ $(( $(date +%s) - $(newest) )) -lt 90 ] || break; sleep 15; done
[ $(( $(date +%s) - $(newest) )) -ge 90 ] || { echo "NOT RUN: a session file still changes"; exit 1; }
cleaned=$(last); trap 'xcrun simctl shutdown "$SIM" 2>/dev/null' EXIT
echo "bundle $(cat "$ROW/built"); start $(date +%H:%M:%S); load $(sysctl -n vm.loadavg); last cleaning $(date -r "$cleaned" +%H:%M:%S); answered: $(cut -f1 "$ROW/sessions.tsv" | paste -sd' ' -)"
/usr/bin/python3 "$here/own.py" --sim "$SIM" || { echo "NOT RUN: the process check"; exit 6; }
/usr/bin/python3 "$here/row.py" --sim "$SIM" --sessions "$ROW/sessions.tsv" --log "$ROW/run.log" --numbers "$ROW/numbers.txt" -- \
  xcodebuild test-without-building -xctestrun "$(ls "$ROW"/dd/Build/Products/*.xctestrun)" -destination "platform=iOS Simulator,id=$SIM" \
  -only-testing:BakeNativeKitTests/FontCacheTimedTests -parallel-testing-enabled NO
code=$?; echo "end $(date +%H:%M:%S); load $(sysctl -n vm.loadavg)"
[ "$(last)" = "$cleaned" ] || echo "THE CLEANING JOB RAN BESIDE THE ROW, it ended $(date -r "$(last)" +%H:%M:%S); no value is dropped"
exit $code
