#!/usr/bin/env bash
# Rows (b) and (c) of #667 PR 2, API 28: bc.sh <serial> c-control|c-verdict|proof|b-control|b-verdict. Rules: RULES-BC.md.
#   (c) each of numbers 2 to 100 in a new process, as installed.   (b) the same after Android compiled the app with the app's own profile.
# control: main against itself. verdict: main against 97667d187; refuses to start without a complete control. (b) also needs the proof and Audit's rule.
# proof: what `speed-profile` compiles of our code, in both APKs. A dump that is empty ends it, with the error text of oatdump.
# (b) has a boot for each part: OUT=bc bc.sh proof, b-control; new boot; OUT=bc-2 bc.sh proof, then b-verdict with OUT=bc. Its first start after the boot is thrown away.
# REMOVES com.bakenative.examples.brownfield before and after, also after a stop. No pair is repeated or added.
# Between two pairs it reads the load and the free space of the machine; below 31,000 MiB it stops with exit 76 and without a table.
# Exit 0: every line is there. It does not mean "within the limit", the table says that. The last line has the counts.
cd "$(dirname "$0")" || exit 2; serial=${1:-$ANDROID_SERIAL}; what=$2; adb="adb -s $serial"; P=com.bakenative.examples.brownfield
PAIRS=${PAIRS:-160}; D=${OUT:-bc}; F=$D/$what.txt; part=${what%-*}; ran=0 passed=0 code=0 stopped= LEAST=${LEAST:-31000}; old=../run2/old.apk new=../pr2/b.apk
case $what in proof) expected=4;; c-*) ROWS="8 0 1 4 7"; expected=$((PAIRS * 10));; b-*) ROWS="8 0 1 4 7 8 0 1 4 7 8"; expected=$((PAIRS * 22));; esac
case $what in proof) ;; ?-control) second=$old;; ?-verdict) second=$new;; *) echo "c-control, c-verdict, proof, b-control or b-verdict?"; exit 2;; esac
end() { trap '' INT TERM; $adb uninstall $P > /dev/null 2>&1; $adb shell pm list packages 2> /dev/null | grep -q "$P" && { echo "$P is still installed"; [ $code = 0 ] && code=1; }; echo "END exit $code, $(date +%T)"; [ -n "$stopped" ] && { echo "$what: STOPPED, $stopped MiB free"; exit 76; }; echo "$what: ran $ran, passed $passed, expected $expected"; exit $code; }
[ -n "$serial" ] && [ "$($adb get-state 2> /dev/null)" = device ] || { echo "no device $serial"; exit 2; }
[ "$($adb shell getprop ro.build.version.sdk | tr -d '\r')" = 28 ] || { echo "not API 28"; exit 2; }
shasum -a 256 -c bc.sha256 > /dev/null || { echo "an APK or a script is not the one in bc.sha256"; exit 2; }
[ -e "$F" ] && { echo "$F is there already: a run never adds to another"; exit 2; }
[ $part = b ] && { python3 -I bc.py may-run-b $D || exit 2; }
[ $what = b-verdict ] && { python3 -I bc.py may-run-b ${PROOF:-bc-2} || { echo "no proof of this boot"; exit 2; }; }
case $what in ?-verdict) python3 -I bc.py $part $D "$PAIRS" control > /dev/null || { echo "no complete control"; exit 2; };; esac
# Nothing is timed before the load of this machine is at or below 8, and a part needs its space.
[ $part = b ] && { python3 -I machine.py start "${START:-32700}" || exit 2; }
mkdir -p $D; trap 'code=143; end' INT TERM; echo "API 28, $what, $(date '+%F %T')"
fresh() { $adb uninstall $P > /dev/null 2>&1; $adb install "$1" > /dev/null || { echo "install of $1 failed"; code=1; }; }
# The app's own profile, written by androidx.profileinstaller as in a user's app, then the compile that Android does when idle.
profile() { local r; r=$($adb shell "am broadcast -a androidx.profileinstaller.action.INSTALL_PROFILE -n $P/androidx.profileinstaller.ProfileInstallReceiver; am force-stop $P; cmd package compile -m speed-profile -f $P" | tr -d '\r'); case $r in *result=1*Success*) ;; *) echo "profile of $1: $r"; code=1;; esac; }
one() { # one <label> <row>: a new process, its one line
  $adb shell "before=\$(pidof -s $P); logcat -c; am start -S -n $P/$P.CatalogActivity --es open intl-first --ei row $2 > /dev/null; t=0; until { pid=\$(pidof -s $P); [ -n \"\$pid\" ] && [ \"\$pid\" != \"\$before\" ] && logcat -d --pid=\$pid | grep -oE 'INTLFIRST .*'; } || [ \$t = 200 ]; do sleep 0.1; t=\$((t+1)); done" | tr -d '\r' | sed "s/^/$1 /" >> "$F"; }
if [ $what = proof ]; then
  : > "$F"
  for v in old new; do fresh "${!v}"; for state in installed profile; do [ $state = profile ] && profile $v
    # An empty dump is never an answer: the error text is kept, printed, and ends the proof.
    O=$($adb shell pm path $P | tr -d '\r' | cut -d: -f2); O=$(dirname "$O")/oat/arm64/base.odex; E=$D/oat-$v-$state.err; : > "$E"
    # The odex names its dex file "base.apk", without a folder, so oatdump finds the methods only from the folder of the app.
    $adb shell "su 0 sh -c 'cd $(dirname "$O")/../.. && oatdump --no-disassemble --no-dump:vmap --oat-file=$O' 2>&1; echo EXIT \$?" | tr -d '\r' | tee >(awk '!/^ |^$/ && (n++ < 100 || /^EXIT/)' >> "$E") | grep -E '^ *[0-9]+: .*dex_method_idx|^ *CODE: ' | gzip > $D/oat-$v-$state.gz
    sleep 1; [ "$(gunzip -c $D/oat-$v-$state.gz | wc -l)" -gt 0 ] && grep -qx 'EXIT 0' "$E" || { echo "no dump of $v, $state, from $O:"; cat "$E"; code=1; end; }
    echo "$v $state" >> "$F"; ran=$((ran + 1)); done; done
  if python3 -I bc.py proof $D; then passed=$ran; else code=1; fi; end
fi
# The first start of the app after the boot: in a file of its own, never in the table.
[ $part = b ] && { fresh $old; profile old; (F=$D/$what-first-start.txt; one "0 old" 8); [ -s "$D/$what-first-start.txt" ] || { echo "no first start"; code=1; }; }
for i in $(seq "$PAIRS"); do [ $((i % 2)) = 1 ] && order="old new" || order="new old"
  for v in $order; do [ $v = old ] && apk=$old || apk=$second
    fresh $apk; [ $part = b ] && profile $v; for r in $ROWS; do one "$i $v" "$r"; done
  done
  stopped=$(python3 -I machine.py "$D/$what-machine.txt" "$LEAST") || { code=76; end; } # Between two pairs, never during one.
done
ran=$(wc -l < "$F" | tr -d ' '); passed=$(grep -cE '^[0-9]+ (old|new) INTLFIRST .*: first number [0-9]+ ns, each after it [0-9]+ ns, list of 100 [0-9]+ ns$' "$F"); [ "$ran" = "$expected" ] && [ "$passed" = "$expected" ] || code=1
python3 -I bc.py $part $D "$PAIRS" "${what#*-}" || code=1; end
