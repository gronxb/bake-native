#!/usr/bin/env bash
# Row (d) of #667 PR 2, API 28: d.sh <serial> d-control|d-verdict. Rules: RULES-D.md. Numbers 2 to 100 of a list in a warm process.
# control: main against itself, 160 pairs. verdict: main against 97667d187, with the pairs that `d.py ad pairs` calculates from the control; refuses to start without it.
# beside.mjs looks once before the first pair, after each pair and between its two sides, never while a side runs; a part that breaks off gets a last look. The first look waits until no agent exists, at most 10 minutes; else NOT STARTED, exit 78. So is a program of ours that is not on the list at the end of that wait, a load above 8 or too little space. Its last line is the first line
# of the result. The script makes the verdict twice before anybody sees a number: with all pairs and without the marked ones (judge.py, twice.py). The same verdict holds, and both are printed.
# Load of ours: void; a build that no lane of ours ran goes to Audit first. More than 15 % marked, or two different verdicts: no table, exit 3, so that no next part starts; the lines go to the coordinator. Audit's decision on the second kind
# goes into <folder>/<part>-audit.txt, and then the table can be printed. If a look fails, the part stops with exit 78.
# d-control ends with the counts of objects and bytes of four rows on both sides, d-counts.txt; the times of the new side are cut off unseen.
# REMOVES com.bakenative.examples.brownfield before and after, also after a stop. No pair is repeated or added.
# One lease and one boot for each part. Between two pairs it reads the load and the free space of the machine; below 31,000 MiB it stops with exit 76 and without a table.
# Exit 0: every line is there. It does not mean "within the limit", the table says that. The last line has the counts.
cd "$(dirname "$0")" || exit 2; serial=${1:-$ANDROID_SERIAL}; what=$2; adb="adb -s $serial"; P=com.bakenative.examples.brownfield
D=${OUT:-ad}; F=$D/$what.txt; ran=0 passed=0 code=0 stopped= LEAST=${LEAST:-31000}; old=old.apk new=new.apk OPEN=intl-bench-one ROWS="8 0 1 4 7 8 4 7 8 4 7"
case $what in d-control) second=$old PAIRS=160;; d-verdict) second=$new; PAIRS=$(python3 -I d.py $D pairs) || { echo "no complete control: $PAIRS"; exit 2; };; *) echo "d-control or d-verdict?"; exit 2;; esac
expected=$((PAIRS * 22))
end() { trap '' INT TERM; [ -z "$looking" ] || { look && echo "the last look: $(cat "$B.txt")" || { echo 'NOT KNOWN what ran beside its end' > "$B.txt"; cat "$B.txt" "$B-error.txt"; }; }; $adb uninstall $P > /dev/null 2>&1; $adb shell pm list packages 2> /dev/null | grep -q "$P" && { echo "$P is still installed"; [ $code = 0 ] && code=1; }; echo "END exit $code, $(date +%T)"; [ -n "$stopped" ] && { echo "$what: STOPPED, $stopped MiB free"; exit 76; }; echo "$what: ran $ran, passed $passed, expected $expected"; exit $code; }
[ -n "$serial" ] && [ "$($adb get-state 2> /dev/null)" = device ] || { echo "no device $serial"; exit 2; }
[ "$($adb shell getprop ro.build.version.sdk | tr -d '\r')" = 28 ] || { echo "not API 28"; exit 2; }
shasum -a 256 -c d.sha256 > /dev/null || { echo "an APK or a script is not the one in d.sha256"; exit 2; }
[ -e "$F" ] && { echo "$F is there already: a run never adds to another"; exit 2; }
BESIDE=${BESIDE:-$HOME/bn-evidence/air-run-list/host/beside/beside.mjs}; LANES=${LANES:-$HOME/bn-evidence/air-run-list/host/lanes.txt}; B=$D/$what-beside; looking=
look() { local l; l=$(node "$BESIDE" look "$B.json" "$LANES" "$@" 2>> "$B-error.txt") && [ -n "$l" ] && echo "$l" > "$B.txt"; }
marks() { node "$BESIDE" marks "$B.json" "$PAIRS" > "$D/$what-marks.json" 2>> "$B-error.txt"; }
beside() { look "$@" || { echo "beside.mjs cannot look, the part stops: $(head -c 300 "$B-error.txt")"; code=78; looking=1; end; }; }
[ "$(cd "$(dirname "$BESIDE")" && shasum -a 256 beside.mjs host-processes.mjs)" = "$(cat beside.sha256)" ] || { echo "beside.mjs or host-processes.mjs is not the one in beside.sha256"; exit 2; }
[ -e "$B.json" ] && { echo "$B.json is there already"; exit 2; }
# Nothing is timed before the load of this machine is at or below 8, and a part needs its space.
python3 -I machine.py start "${START:-31000}" || exit 2
mkdir -p $D; trap 'code=143; end' INT TERM; echo "API 28, $what, $PAIRS pairs, $(date '+%F %T')"
fresh() { $adb uninstall $P > /dev/null 2>&1; $adb install "$1" > /dev/null || { echo "install of $1 failed"; code=1; }; }
one() { # one <label> <row>: a new process, its one line
  $adb shell "before=\$(pidof -s $P); logcat -c; am start -S -n $P/$P.CatalogActivity --es open $OPEN --ei row $2 > /dev/null; t=0; until { pid=\$(pidof -s $P); [ -n \"\$pid\" ] && [ \"\$pid\" != \"\$before\" ] && logcat -d --pid=\$pid | grep -oE '(INTLFIRST|INTLBENCH [^E]).*'; } || [ \$t = 200 ]; do sleep 0.1; t=\$((t+1)); done" | tr -d '\r' | sed "s/^/$1 /" >> "${3:-$F}"; }
# The first start of the app after the boot: in a file of its own, never in the table.
fresh $old; (F=$D/$what-first-start.txt; one "0 old" 8); [ -s "$D/$what-first-start.txt" ] || { echo "no first start"; code=1; }
echo "beside.mjs and host-processes.mjs as in beside.sha256, host-processes.txt $(shasum -a 256 "$(dirname "$BESIDE")/host-processes.txt" | cut -d' ' -f1)"; beside
# That look can wait for minutes, so the load and the space are read again. Nothing is timed yet.
{ python3 -I -c 'import os, sys; sys.exit(os.getloadavg()[0] > 8)' && python3 -I machine.py start "${START:-31000}"; } || { echo 'NOT STARTED: after the wait of the first look the load is above 8, or too little is free' | tee -a "$B-error.txt"; code=78; end; }
looking=1
for i in $(seq "$PAIRS"); do [ $((i % 2)) = 1 ] && order="old new" || order="new old"
  for v in $order; do [ $v = "${order%% *}" ] || beside inside; [ $v = old ] && apk=$old || apk=$second
    fresh $apk; for r in $ROWS; do one "$i $v" "$r"; done
  done
  stopped=$(python3 -I machine.py "$D/$what-machine.txt" "$LEAST") || { code=76; end; } # Between two pairs, never during one. The load first: the look starts two programs itself.
  beside
done
marks || { echo "beside.mjs cannot say which pairs are marked: $(head -c 300 "$B-error.txt")"; code=78; }
ran=$(wc -l < "$F" | tr -d ' '); looking=; passed=$(grep -cE '^[0-9]+ (old|new) INTL(BENCH .* numbers 2 to 100) [0-9]+ ns$' "$F"); [ "$ran" = "$expected" ] && [ "$passed" = "$expected" ] || code=1
if [ $what = d-control ]; then C=$D/d-counts.txt # After the last pair. Counts only.
  for v in old new; do fresh $v.apk; for r in 8 0 1 7; do one "$v" "$r" "$C.part"; sed -E 's/format [0-9]+ ns, /warm /; s/first use of a formatter [0-9]+ ns, /first use of a formatter /; s/; list of 100.*//' "$C.part" >> "$C"; rm -f "$C.part"; done; done
  [ "$(grep -cE '^(old|new) INTLBENCH [^:]+: warm -?[0-9]+ bytes; first use of a formatter -?[0-9]+ bytes; [0-9]+ objects$' "$C")" = 8 ] || { echo "the counts are not complete"; code=1; }; fi
python3 -I d.py $D "${what#*-}"; c=$?; [ $c = 0 ] || [ $code != 0 ] || { code=1; [ $c != 3 ] || code=3; } # Prints the line of beside.mjs first, and no table after an alarm.
[ $what != d-control ] || { echo "counts after the last pair, no times:"; cat "$C"; }; end
