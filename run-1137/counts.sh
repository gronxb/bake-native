#!/usr/bin/env bash
# What each later formatter with its first number costs in calls and Java objects, ko-KR, from JavaScript: counts.sh <serial>. API 28. No time, no pairs. Rules: RULES-COST.md.
# base.apk (97667d187) and head.apk (c7473903a), two processes of each for the objects and two for the calls. Runs once, before ko-verdict; the table is cost/counts.txt.
# Each process makes 100 numbers and 100 formatters that do not count, says "ready", waits ten seconds, says "start" and makes its formatters: 100,000 for the objects, 300 for the calls.
# Objects: the process writes its own total at SIGQUIT, once in the ten seconds and once after the end. Calls: a method trace that starts in the ten seconds.
# REMOVES com.bakenative.examples.brownfield before and after, its trace in /data/local/tmp and the two files that each SIGQUIT made in /data/anr.
# Exit 0 only if every case is there; it does not mean that nothing is higher. The last line has the counts of the cases.
cd "$(dirname "$0")" || exit 2; serial=${1:-$ANDROID_SERIAL}; adb="adb -s $serial"; P=com.bakenative.examples.brownfield; T=/data/local/tmp/88f3-counts.trace; O=${OUT:-cost}; D=$O/counts; MANY=${MANY:-100000}; FEW=${FEW:-300}; ran=0 passed=0 code=0 expected=8
end() { trap '' INT TERM; $adb shell rm -f $T > /dev/null 2>&1; $adb uninstall $P > /dev/null 2>&1; $adb shell pm list packages 2> /dev/null | grep -q "$P" && { echo "$P is still installed"; code=1; }; echo "END exit $code, $(date +%T), $SECONDS s since the start of the script"; echo "counts: ran $ran, passed $passed, expected $expected"; exit $code; }
refuse() { echo "$1"; echo "counts: ran 0, passed 0, expected $expected"; exit 2; }
[ -n "$serial" ] && [ "$($adb get-state 2> /dev/null)" = device ] || refuse "no device $serial"
prop() { $adb shell getprop "$1" | tr -d '\r'; }
[ "$(prop ro.build.version.sdk)" = 28 ] && [ "$(prop ro.debuggable)" = 1 ] || refuse "not API 28, or this image cannot trace a release app"
shasum -a 256 -c on667.sha256 > /dev/null || refuse "a file is not the one in on667.sha256"
[ -e "$D" ] || [ -e "$O/counts.txt" ] && refuse "counts are there already: a run never adds to another"
mkdir -p "$D"; trap 'code=143; end' INT TERM; $adb uninstall $P > /dev/null 2>&1; echo "API 28, counts, $(date '+%F %T')"
start() { $adb shell "before=\$(pidof -s $P); logcat -c; am start -S -n $P/$P.CatalogActivity --es open no-touch --es renderer octane --es BakeE2EProps %7B%22cost%22%3A%22count-$1%22%7D > /dev/null; t=0; until { pid=\$(pidof -s $P); [ -n \"\$pid\" ] && [ \"\$pid\" != \"\$before\" ] && logcat -d --pid=\$pid | grep -q 'INTLCOST count ready' && echo \$pid; } || [ \$t = 200 ]; do sleep 0.1; t=\$((t+1)); done" | tr -d '\r'; }
said() { $adb shell "logcat -d --pid=$1 | grep -c 'INTLCOST count $2'" | tr -d '\r'; }
wait_done() { $adb shell "t=0; until logcat -d --pid=$1 | grep -q 'INTLCOST count done $2' || [ \$t = 600 ]; do sleep 0.5; t=\$((t+1)); done"; [ "$(said $1 "done $2")" = 1 ]; }
total() { # total <pid> <file>: SIGQUIT, then the whole text the process wrote, and its file is removed
  local f; f=$($adb shell "su 0 sh -c 'kill -3 $1; t=0; until f=\$(grep -l -e \"----- end $1 -----\" /data/anr/* 2> /dev/null) || [ \$t = 60 ]; do sleep 0.1; t=\$((t+1)); done; echo \$f'" | tr -d '\r')
  case $f in /data/anr/*[!a-zA-Z0-9_./-]*|'') echo "no one file of process $1: $f"; return 1;; /data/anr/*) ;; *) echo "no file of process $1: $f"; return 1;; esac
  $adb shell "su 0 cat $f" > "$2"; $adb shell "su 0 rm $f"; python3 -I counts.py --dump "$2" "$1"; }
objects() { local pid; pid=$(start "$MANY"); [ -n "$pid" ] || { echo 'no "ready"'; return 1; }
  total "$pid" "$D/$1-before.txt" || return 1; [ "$(said $pid start)" = 0 ] || { echo 'the first total came too late'; return 1; }
  wait_done "$pid" "$MANY" || { echo 'no "done"'; return 1; }; total "$pid" "$D/$1-after.txt" || return 1; echo "$pid" > "$D/$1-pid.txt"; echo "$MANY" > "$D/$1-n.txt"; }
calls() { local pid; pid=$(start "$FEW"); [ -n "$pid" ] || { echo 'no "ready"'; return 1; }
  $adb shell "rm -f $T; am profile start --streaming $P $T" > /dev/null; [ "$(said $pid start)" = 0 ] || { echo 'the trace came too late'; return 1; }
  wait_done "$pid" "$FEW" || { echo 'no "done"'; return 1; }
  $adb shell "am profile stop $P; a=-1; t=0; until [ \$t = 100 ]; do b=\$(stat -c %s $T); [ \"\$b\" = \"\$a\" ] && [ \"\$b\" -gt 1000 ] && break; a=\$b; sleep 0.5; t=\$((t+1)); done" > /dev/null
  $adb pull $T "$D/$1.trace" > /dev/null && python3 -I counts.py --trace "$D/$1.trace" "$FEW"; }
for v in base:1 head:1 head:2 base:2; do side=${v%:*}; $adb uninstall $P > /dev/null 2>&1; $adb install "$side.apk" > /dev/null || { echo "install of $side.apk failed"; code=1; }
  start 1 > /dev/null # The first start after an install does not count.
  for case in objects calls; do ran=$((ran + 1)); if $case "$side-${v#*:}"; then passed=$((passed + 1)); else code=1; echo "FAILED: $case of $side-${v#*:}"; fi; done
done
[ $code = 0 ] && { python3 -I counts.py "$D" > "$D/table.txt" && cp "$D/table.txt" "$O/counts.txt" || code=1; cat "$D/table.txt"; }; end
