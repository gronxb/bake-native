#!/usr/bin/env bash
# Rows (a) and (d) of #667 PR 2, API 28: ad.sh <serial> a-control|a-verdict|d-control|d-verdict. Rules: RULES-AD.md.
#   (a) the first formatter and the first number of a new process, as installed, CPU time of the thread.   (d) numbers 2 to 100 of a list in a warm process.
# control: main against itself. verdict: main against 97667d187; refuses to start without a complete control.
# REMOVES com.bakenative.examples.brownfield before and after, also after a stop. No pair is repeated or added.
# One lease and one boot for each part. Between two pairs it reads the load and the free space of the machine; below 31,000 MiB it stops with exit 76 and without a table.
# Exit 0: every line is there. It does not mean "within the limit", the table says that. The last line has the counts.
cd "$(dirname "$0")" || exit 2; serial=${1:-$ANDROID_SERIAL}; what=$2; adb="adb -s $serial"; P=com.bakenative.examples.brownfield
PAIRS=${PAIRS:-160}; D=${OUT:-ad}; F=$D/$what.txt; part=${what%-*}; ran=0 passed=0 code=0 stopped= LEAST=${LEAST:-31000}; old=old.apk new=new.apk
case $what in a-*) OPEN=intl-first ROWS="8 0 1 4 7 8 0 1 4 7 8 0 1 4 7"; expected=$((PAIRS * 30));; d-*) OPEN=intl-bench-one ROWS="8 0 1 4 7 8 4 7 8 4 7"; expected=$((PAIRS * 22));; esac
case $what in ?-control) second=$old;; ?-verdict) second=$new;; *) echo "a-control, a-verdict, d-control or d-verdict?"; exit 2;; esac
end() { trap '' INT TERM; $adb uninstall $P > /dev/null 2>&1; $adb shell pm list packages 2> /dev/null | grep -q "$P" && { echo "$P is still installed"; [ $code = 0 ] && code=1; }; echo "END exit $code, $(date +%T)"; [ -n "$stopped" ] && { echo "$what: STOPPED, $stopped MiB free"; exit 76; }; echo "$what: ran $ran, passed $passed, expected $expected"; exit $code; }
[ -n "$serial" ] && [ "$($adb get-state 2> /dev/null)" = device ] || { echo "no device $serial"; exit 2; }
[ "$($adb shell getprop ro.build.version.sdk | tr -d '\r')" = 28 ] || { echo "not API 28"; exit 2; }
shasum -a 256 -c ad.sha256 > /dev/null || { echo "an APK or a script is not the one in ad.sha256"; exit 2; }
[ -e "$F" ] && { echo "$F is there already: a run never adds to another"; exit 2; }
case $what in ?-verdict) python3 -I ad.py $part $D "$PAIRS" control > /dev/null 2>&1 || { echo "no complete control"; exit 2; };; esac
# Nothing is timed before the load of this machine is at or below 8, and a part needs its space.
python3 -I machine.py start "${START:-32700}" || exit 2
mkdir -p $D; trap 'code=143; end' INT TERM; echo "API 28, $what, $(date '+%F %T')"
fresh() { $adb uninstall $P > /dev/null 2>&1; $adb install "$1" > /dev/null || { echo "install of $1 failed"; code=1; }; }
one() { # one <label> <row>: a new process, its one line
  $adb shell "before=\$(pidof -s $P); logcat -c; am start -S -n $P/$P.CatalogActivity --es open $OPEN --ei row $2 > /dev/null; t=0; until { pid=\$(pidof -s $P); [ -n \"\$pid\" ] && [ \"\$pid\" != \"\$before\" ] && logcat -d --pid=\$pid | grep -oE '(INTLFIRST|INTLBENCH [^E]).*'; } || [ \$t = 200 ]; do sleep 0.1; t=\$((t+1)); done" | tr -d '\r' | sed "s/^/$1 /" >> "$F"; }
# The first start of the app after the boot: in a file of its own, never in the table.
fresh $old; (F=$D/$what-first-start.txt; one "0 old" 8); [ -s "$D/$what-first-start.txt" ] || { echo "no first start"; code=1; }
for i in $(seq "$PAIRS"); do [ $((i % 2)) = 1 ] && order="old new" || order="new old"
  for v in $order; do [ $v = old ] && apk=$old || apk=$second
    fresh $apk; for r in $ROWS; do one "$i $v" "$r"; done
  done
  stopped=$(python3 -I machine.py "$D/$what-machine.txt" "$LEAST") || { code=76; end; } # Between two pairs, never during one.
done
ran=$(wc -l < "$F" | tr -d ' '); passed=$(grep -cE '^[0-9]+ (old|new) INTL(FIRST .* CPU of the first number|BENCH .* numbers 2 to 100) [0-9]+ ns$' "$F"); [ "$ran" = "$expected" ] && [ "$passed" = "$expected" ] || code=1
python3 -I ad.py $part $D "$PAIRS" "${what#*-}" || code=1; end
