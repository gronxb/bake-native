#!/usr/bin/env bash
# What the repair costs and what it saves on a device: device-cost.sh <serial>. For causes, not a verdict. 20 new processes each, in turn; about 1 minute.
#   list before/after: addNamesWithoutScript() on Android 9's 707 names. likely: the first question to ICU, and the second.
# Writes only /data/local/tmp/i1137 and removes it, also after a stop. No retry. Exit 0: all 60 processes answered. The last line has the count.
cd "$(dirname "$0")" || exit 2; serial=${1:-$ANDROID_SERIAL}; adb="adb -s $serial"; T=/data/local/tmp/i1137; n=0
[ -n "$serial" ] && [ "$($adb get-state 2> /dev/null)" = device ] || { echo "no device"; echo "device-cost: 0 of 60"; exit 2; }
end() { trap '' INT TERM; $adb shell rm -rf $T; echo "device-cost: $n of 60"; [ "$n" = 60 ] && [ "${1:-0}" = 0 ]; exit; }
shasum -a 256 -c repair.sha256 > /dev/null || { echo 'a file is not the one in repair.sha256'; echo 'device-cost: 0 of 60'; exit 2; }
V=$($adb shell getprop ro.build.version.sdk | tr -d '\r'); out=device-cost-$V.txt; [ -e "$out" ] && { echo "$out is there already"; echo "device-cost: 0 of 60"; exit 2; }
trap 'end 143' INT TERM; $adb shell mkdir -p $T; $adb push android-before android-after likely.dex names.txt $T/ > /dev/null || end 1
for i in $(seq 20); do
  for v in before after; do echo "$v $($adb shell "$T/android-$v < $T/names.txt" | tr -d '\r')"; done
  echo "likely $($adb shell "CLASSPATH=$T/likely.dex app_process $T Likely" | tr -d '\r')"
done > "$out"
python3 -I - "$out" "$V" <<'P'
import statistics as s, sys
rows = [l.split() for l in open(sys.argv[1])]; mid = lambda x: f'median {s.median(x)/1000:.1f} us, {min(x)/1000:.1f} to {max(x)/1000:.1f}'
for v in ('before', 'after'): print(f'API {sys.argv[2]} list {v}:', mid([int(r[3]) for r in rows if r[0] == v and len(r) == 4]))
q = [r for r in rows if r[0] == 'likely' and len(r) == 5 and r[1] == 'zh-Hant-TW' and r[3] == 'zh-Hant-HK']
print('likely, first question:', mid([int(r[2]) for r in q])); print('likely, second question:', mid([int(r[4]) for r in q]))
P
n=$(grep -cE '^(before|after) 726 19 [0-9]+$|^likely zh-Hant-TW [0-9]+ zh-Hant-HK [0-9]+$' "$out"); end 0
