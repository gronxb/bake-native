#!/usr/bin/env bash
# The two cost rows of #1137, API 28, from JavaScript: cost.sh <serial> ko-control|ko-verdict|zh|zh-spread. Rules: RULES-COST.md.
# Row 1: ko-control: base.apk (97667d187) against itself. ko-verdict: base.apk against head.apk (c7473903a); refuses to start without a complete control and without the counts of counts.sh.
# Row 2: zh: head.apk alone, twice in each pair (sides a and b); the two against each other are its control.
# zh-spread, before zh: the same with base.apk (97667d187), 14 pairs = 56 processes. It prints how far the values lie apart and how many pairs zh needs; no value, no verdict.
# beside.mjs looks once before the first pair, after each pair and between its two sides, never while a side runs; a part that breaks off gets a last look. The first look waits until no agent exists, at most 10 minutes; else NOT STARTED, exit 78. So is a program of ours that is not on the list at the end of that wait, a load above 8 or too little space. Its last line is the first line
# of the result. The script makes the verdict twice before anybody sees a number: with all pairs and without the marked ones (judge.py, twice.py). The same verdict holds, and both are printed.
# Load of ours: void; a build that no lane of ours ran goes to Audit first. More than 15 % marked, or two different verdicts: no table, exit 3, so that no next part starts; the lines go to the coordinator. Audit's decision on the second kind
# goes into <folder>/<part>-audit.txt, and then the table can be printed. If a look fails, the part stops with exit 78.
# REMOVES com.bakenative.examples.brownfield before and after, also after a stop. No pair is repeated or added.
# One lease and one boot for each part. Between two pairs it reads the load and the free space of the machine; below 31,000 MiB it stops with exit 76 and without a table.
# Exit 0: every line is there. It does not mean "within the limit", the table says that. The last line has the counts.
cd "$(dirname "$0")" || exit 2; serial=${1:-$ANDROID_SERIAL}; what=$2; adb="adb -s $serial"; P=com.bakenative.examples.brownfield; D=${OUT:-cost}; F=$D/$what.txt; ran=0 passed=0 code=0 stopped= LEAST=${LEAST:-31000}
case $what in ko-control) one=base two=base each=4;; ko-verdict) one=base two=head each=4;; zh) one=head two=head each=3;; zh-spread) one=base two=base each=3 PAIRS=${PAIRS:-14};; *) echo "ko-control, ko-verdict, zh or zh-spread?"; exit 2;; esac; PAIRS=${PAIRS:-160}; expected=$((PAIRS * 2 * each))
end() { trap '' INT TERM; [ -z "$looking" ] || { look && echo "the last look: $(cat "$B.txt")" || { echo 'NOT KNOWN what ran beside its end' > "$B.txt"; cat "$B.txt" "$B-error.txt"; }; }; $adb uninstall $P > /dev/null 2>&1; $adb shell pm list packages 2> /dev/null | grep -q "$P" && { echo "$P is still installed"; [ $code = 0 ] && code=1; }; echo "END exit $code, $(date +%T), $SECONDS s since the start of the script"; [ -n "$stopped" ] && { echo "cost $what: STOPPED, $stopped MiB free"; exit 76; }; echo "cost $what: ran $ran, passed $passed, expected $expected"; exit $code; }
refuse() { echo "$1"; echo "cost $what: ran 0, passed 0, expected $expected"; exit 2; }
[ -n "$serial" ] && [ "$($adb get-state 2> /dev/null)" = device ] || refuse "no device $serial"
[ "$($adb shell getprop ro.build.version.sdk | tr -d '\r')" = 28 ] || refuse "not API 28"
shasum -a 256 -c on667.sha256 > /dev/null || refuse "a file is not the one in on667.sha256"
[ -e "$F" ] && refuse "$F is there already: a run never adds to another"
BESIDE=${BESIDE:-$HOME/bn-evidence/air-run-list/host/beside/beside.mjs}; LANES=${LANES:-$HOME/bn-evidence/air-run-list/host/lanes.txt}; B=$D/$what-beside; looking=
look() { local l; l=$(node "$BESIDE" look "$B.json" "$LANES" "$@" 2>> "$B-error.txt") && [ -n "$l" ] && echo "$l" > "$B.txt"; }
marks() { node "$BESIDE" marks "$B.json" "$PAIRS" > "$D/$what-marks.json" 2>> "$B-error.txt"; }
beside() { look "$@" || { echo "beside.mjs cannot look, the part stops: $(head -c 300 "$B-error.txt")"; code=78; looking=1; end; }; }
[ "$(cd "$(dirname "$BESIDE")" && shasum -a 256 beside.mjs host-processes.mjs)" = "$(cat beside.sha256)" ] || refuse "beside.mjs or host-processes.mjs is not the one in beside.sha256"
[ -e "$B.json" ] && refuse "$B.json is there already"
[ $what != ko-verdict ] || python3 -I cost.py $D "$PAIRS" ko-control --quiet || refuse "no complete control"
[ $what != ko-verdict ] || tail -1 $D/counts.txt 2> /dev/null | grep -q '^each later formatter, ko-KR: ' || refuse "no counts: counts.sh runs before the verdict"
python3 -I machine.py start "${START:-31000}" || refuse "not started"
mkdir -p $D; trap 'code=143; end' INT TERM; echo "API 28, cost $what, $(date '+%F %T')"
one() { # one <label> <kind>: a new process, its one line
  $adb shell "before=\$(pidof -s $P); logcat -c; am start -S -n $P/$P.CatalogActivity --es open no-touch --es renderer octane --es BakeE2EProps %7B%22cost%22%3A%22$2%22%7D > /dev/null; t=0; until { pid=\$(pidof -s $P); [ -n \"\$pid\" ] && [ \"\$pid\" != \"\$before\" ] && logcat -d --pid=\$pid | grep -oE 'INTLCOST .*'; } || [ \$t = 200 ]; do sleep 0.1; t=\$((t+1)); done" | tr -d '\r' | sed "s/^/$1 /" >> "$F"; }
echo "beside.mjs and host-processes.mjs as in beside.sha256, host-processes.txt $(shasum -a 256 "$(dirname "$BESIDE")/host-processes.txt" | cut -d' ' -f1)"; beside
# That look can wait for minutes, so the load and the space are read again. Nothing is timed yet.
{ python3 -I -c 'import os, sys; sys.exit(os.getloadavg()[0] > 8)' && python3 -I machine.py start "${START:-31000}"; } || { echo 'NOT STARTED: after the wait of the first look the load is above 8, or too little is free' | tee -a "$B-error.txt"; code=78; end; }
looking=1
for i in $(seq "$PAIRS"); do [ $((i % 2)) = 1 ] && order="a b" || order="b a"; kinds="ko ko ko"; [ $each = 4 ] || { [ $(((i - 1) / 2 % 2)) = 0 ] && kinds="tw-1 tw-2" || kinds="tw-2 tw-1"; }
  for v in $order; do [ $v = "${order%% *}" ] || beside inside; [ $v = a ] && apk=$one.apk || apk=$two.apk
    $adb uninstall $P > /dev/null 2>&1; $adb install $apk > /dev/null || { echo "install of $apk failed"; code=1; }
    one "$i first-start" ko # The first start after an install is not judged.
    for k in $kinds; do one "$i $v" $k; done
  done
  stopped=$(python3 -I machine.py "$D/$what-machine.txt" "$LEAST") || { code=76; end; } # Between two pairs, never during one. The load first: the look starts two programs itself.
  beside
done
marks || { echo "beside.mjs cannot say which pairs are marked: $(head -c 300 "$B-error.txt")"; code=78; }
looking=; ran=$(wc -l < "$F" | tr -d ' ')
passed=$(grep -cE '^[0-9]+ (a|b|first-start) INTLCOST (ko first [0-9]+ list [0-9]+ later [0-9]+ length [0-9]+|tw-[12] ko [0-9]+ zh [0-9]+ later ko [0-9]+ zh [0-9]+)$' "$F"); [ "$ran" = "$expected" ] && [ "$passed" = "$expected" ] || code=1
python3 -I cost.py $D "$PAIRS" "$what"; c=$?; [ $c = 0 ] || [ $code != 0 ] || { code=1; [ $c != 3 ] || code=3; }; end
