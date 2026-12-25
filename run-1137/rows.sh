#!/usr/bin/env bash
# #1137 merged with #667 PR 2 on Android, from JavaScript: rows.sh <serial>, API 28 or 34. main's app beside it.
#   1,718 checks of numbers, 27 rules, 86 rows of languages (the resolved names, zh-TW-u-nu-roman and zh-HK-u-nu-roman among them).
# REMOVES com.bakenative.examples.brownfield before and after, also after a stop. No retry. Exit 0: every row is there and as wanted. The last line has the counts.
cd "$(dirname "$0")" || exit 2; serial=${1:-$ANDROID_SERIAL}; adb="adb -s $serial"; P=com.bakenative.examples.brownfield; ran=0 passed=0 expected=1831 code=0
end() { trap '' INT TERM; $adb uninstall $P > /dev/null 2>&1; $adb shell pm list packages 2> /dev/null | grep -q "$P" && { echo "$P is still installed"; [ $code = 0 ] && code=1; }; echo "END exit $code, $(date +%T)"; echo "rows: ran $ran, passed $passed, expected $expected"; exit $code; }
[ -n "$serial" ] && [ "$($adb get-state 2> /dev/null)" = device ] || { echo "no device $serial"; echo "rows: ran 0, passed 0, expected $expected"; exit 2; }
V=$($adb shell getprop ro.build.version.sdk | tr -d '\r'); D=${OUT:-rows}; O=$D/api$V; [ "$V" = 28 ] || [ "$V" = 34 ] || { echo "API $V is not 28 or 34"; echo "rows: ran 0, passed 0, expected $expected"; exit 2; }
shasum -a 256 -c on667.sha256 > /dev/null || { echo "a file is not the one in on667.sha256"; echo "rows: ran 0, passed 0, expected $expected"; exit 2; }
[ -e "$O-main.log" ] && { echo "$O-main.log is there already"; echo "rows: ran 0, passed 0, expected $expected"; exit 2; }
mkdir -p "$D"; trap 'code=143; end' INT TERM; echo "API $V, rows, $(date '+%F %T')"
for v in main head; do
  $adb uninstall $P > /dev/null 2>&1; $adb install $v.apk > /dev/null || { echo "install of $v.apk failed"; code=1; }
  $adb logcat -G 4M; $adb logcat -c; $adb shell am start -S -W -n $P/$P.CatalogActivity --es open no-touch --es renderer octane > /dev/null
  for i in $(seq 90); do pid=$($adb shell pidof -s $P | tr -d '\r'); [ -n "$pid" ] && $adb logcat -d --pid="$pid" > "$O-$v.log" && grep -q "NUMLOC END" "$O-$v.log" && break; [ "$i" = 90 ] && { echo "$v: no end after 90 s"; code=1; }; sleep 1; done
done
python3 -I table.py expected.json "$O-head.log" new "$O-differences.json" | tee "$O-table.txt"; n=$(sed -n 's/^new: \([0-9]*\) of 1718 checks: .* \([0-9]*\) fault.*/\1 \2/p' "$O-table.txt"); [ -n "$n" ] && ran=${n% *} && passed=$((${n% *} - ${n#* }))
python3 -I rules.py "$O-head.log" "$V" | tee "$O-rules.txt"; ran=$((ran + $(grep -c 'NUMRULE \[' "$O-head.log"))); m=$(sed -n 's/^rules: \([0-9]*\) of.*/\1/p' "$O-rules.txt"); passed=$((passed + ${m:-0}))
python3 -I locales.py "$O-main.log" "$O-head.log" > "$O-locales.txt" || code=1; cat "$O-locales.txt"; m=$(sed -n 's/^locales: \([0-9]*\) rows, \([0-9]*\) as wanted/\1 \2/p' "$O-locales.txt"); [ -n "$m" ] && ran=$((ran + ${m% *})) && passed=$((passed + ${m#* }))
[ "$ran" = "$expected" ] && [ "$passed" = "$expected" ] || code=1; end
