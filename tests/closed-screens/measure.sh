#!/bin/sh
# Memory of 20 closed screens in one living root (#547). About 70 seconds for one run.
#   sh tests/closed-screens/measure.sh <serial> <app.apk> <output directory> <none|collect|purge|both>
# After the 20 screens and 20 s without work the app does nothing, collects, purges the allocator, or both.
# The numbers of Hermes come from the app's log, the others from `dumpsys meminfo`. No screenshots, no taps.
set -eu
serial=$1; apk=$2; out=$3; mode=$4
case $mode in none|collect|purge|both) ;; *) echo "no mode $mode"; exit 2 ;; esac
pkg=com.bakenative.examples.brownfield
adb() { command adb -s "$serial" "$@" < /dev/null; }
mkdir -p "$out"
[ ! -e "$out/log.txt" ] || { echo "$out has a run already"; exit 1; }

# The line of a step, or an error after <seconds>.
step() {
  end=$(($(date +%s) + $2))
  while ! grep -q "N547 step=$1 " "$out/log.txt"; do
    kill -0 "$log" 2>/dev/null || { echo "the log ended before $1"; exit 1; }
    [ -n "$(adb shell pidof $pkg)" ] || { echo "the app ended before $1"; exit 1; }
    [ "$(date +%s)" -lt "$end" ] || { echo "no $1 after $2 s"; exit 1; }
    sleep 1
  done
}
memory() { adb shell dumpsys meminfo $pkg > "$out/mem-$1.txt"; }

adb install -r "$apk" > "$out/install.txt"
adb shell am force-stop $pkg
adb shell setprop debug.bn547 $mode
adb logcat -c
command adb -s "$serial" logcat -v time > "$out/log.txt" < /dev/null &
log=$!
trap 'kill $log 2>/dev/null || true; adb shell am force-stop $pkg || true; adb shell "setprop debug.bn547 \"\"" || true' EXIT
adb shell am start -W -n $pkg/.CatalogActivity --es open closed-screens > "$out/start.txt"
sleep 1

step start 30; memory start
step open 30; memory open
step again 30; memory again
step closed 60; memory closed
step idle 90; memory idle
step acted 60; memory acted
grep -q "N547 mode=$mode " "$out/log.txt" || { echo "the app did not run mode $mode"; exit 1; }
grep -o "N547 mode=.*" "$out/log.txt"

rounds=$(grep -c "N547 step=round-" "$out/log.txt")
[ "$rounds" -eq 20 ] || { echo "$rounds of 20 rounds"; exit 1; }
if grep -q "N547.*external=undefined" "$out/log.txt"; then echo "Hermes gave no numbers"; exit 1; fi
grep -o "N547 step=.*" "$out/log.txt" | tee "$out/hermes.txt"
echo "step nativeHeapPss javaHeapPss totalPss nativeAlloc views (KB)" | tee "$out/memory.txt"
for s in start open again closed idle acted; do
  awk -v s=$s '/^  Native Heap /{a=$(NF-1)} /Java Heap:/{j=$3} /Native Heap:/{n=$3} /TOTAL:/{t=$2} /TOTAL PSS:/{t=$3} / Views:/{v=$2}
    END{ if (n=="" || t=="" || v=="") exit 1; print s, n, j, t, a, v }' "$out/mem-$s.txt" | tee -a "$out/memory.txt"
done
[ "$(wc -l < "$out/memory.txt")" -eq 7 ] || { echo "a reading is missing"; exit 1; }
