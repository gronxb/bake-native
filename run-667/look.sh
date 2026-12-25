#!/usr/bin/env bash
# Why did `bc.sh proof` read nothing at 12:33 on 25 Dec? look.sh <serial>, API 28. No timed row, no verdict, no app start. It keeps every error text.
# main's APK, as installed and with the profile applied: rights, files, and five ways to ask oatdump. Answers go through the pipe to look/ here, nothing big is written on the device.
# REMOVES com.bakenative.examples.brownfield before and after, also after a stop.
cd "$(dirname "$0")" || exit 2; adb="adb -s ${1:?serial}"; P=com.bakenative.examples.brownfield; ran=0; [ ! -e look ] || { echo "look/ is there already"; exit 2; }
[ "$($adb shell getprop ro.build.version.sdk | tr -d '\r')" = 28 ] || { echo "not API 28"; exit 2; }
end() { $adb uninstall $P > /dev/null 2>&1; echo "look: ran $ran, expected 10"; }; trap end EXIT; trap 'exit 143' INT TERM
mkdir look; $adb uninstall $P > /dev/null 2>&1
$adb shell 'getprop ro.build.fingerprint; id; su 0 id; which su oatdump profman; getenforce; oatdump --help 2>&1 | head -100' > look/device.txt 2>&1; head -8 look/device.txt
$adb install ../run2/old.apk
for state in installed profile; do
  [ $state = profile ] && $adb shell "am broadcast -a androidx.profileinstaller.action.INSTALL_PROFILE -n $P/androidx.profileinstaller.ProfileInstallReceiver; am force-stop $P; cmd package compile -m speed-profile -f $P" 2>&1 | tee look/profile.txt
  A=$($adb shell pm path $P | tr -d '\r' | cut -d: -f2); O=$(dirname "$A")/oat/arm64/base.odex; echo "== $state, $O"
  { $adb shell "ls -lR $(dirname "$A")"; $adb shell "su 0 ls -lR $(dirname "$A")"; $adb shell dumpsys package $P | grep -A6 'Dexopt state'; } > look/files-$state.txt 2>&1; grep -E 'odex|vdex|status|denied' look/files-$state.txt
  n=0; for ask in "su 0 oatdump --no-disassemble --no-dump:vmap --oat-file=$O" "oatdump --no-disassemble --no-dump:vmap --oat-file=$O" "su 0 oatdump --no-disassemble --oat-file=$O" "su 0 oatdump --no-disassemble --no-dump:vmap --image=/system/framework/boot.art --oat-file=$O" "su 0 oatdump --header-only --oat-file=$O"; do
    n=$((n + 1)); f=look/$state-$n
    # The answer and the error text come mixed in one pipe; the first way is kept whole, the others up to 4,000 lines.
    $adb shell "$ask 2>&1; echo EXIT \$?" | tr -d '\r' | { [ $n = 1 ] && cat || head -4000; } | gzip > $f.gz
    echo "$n: lines $(gunzip -c $f.gz | wc -l | tr -d ' '), methods $(gunzip -c $f.gz | grep -c dex_method_idx), codes $(gunzip -c $f.gz | grep -c 'CODE: ('), $(gunzip -c $f.gz | tail -1 | cut -c1-60) | $(gunzip -c $f.gz | head -1 | cut -c1-160)"; ran=$((ran + 1))
  done
done
du -sk look
