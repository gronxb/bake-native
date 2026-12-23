#!/bin/bash
# run.sh <adb serial> <apk> <output folder>   The biometrics module against the real fingerprint service of an emulator.
# For a throwaway emulator without a screen lock: it sets the PIN 1111, enrolls finger 1, and removes both at the end.
# It ends with "OK (n checks)", or exit 1. Every answer is also a line in <output folder>/steps.txt.
set -u
S=${1:?serial}; APK=${2:?apk}; O=${3:?output folder}; mkdir -p "$O"; : > "$O/steps.txt"
P=com.bakenative.registrymodules.test; PIN=1111; n=0; id=0; bad=0; locked=
a() { adb -s "$S" "$@"; }
say() { echo "$(date +%T) $*" | tee -a "$O/steps.txt"; }
unlocked() { a shell locksettings verify 2>&1 | grep -q 'verified successfully'; } # without a PIN: is there no lock?
unlock() { # the fingerprint goes with the PIN
  [ -n "$locked" ] || return 0
  for _ in 1 2 3; do a shell locksettings clear --old $PIN > /dev/null 2>&1; unlocked && { locked=; say "no screen lock is left"; return 0; }; sleep 2; done
  say "A SCREEN LOCK IS LEFT, PIN $PIN. By hand: adb -s $S shell locksettings clear --old $PIN"; return 1
}
finish() { # also when a step fails or the run is stopped
  local r=$?; trap - EXIT; unlock || r=1; a uninstall $P > /dev/null 2>&1; exit $r
}
trap finish EXIT; trap 'exit 130' INT TERM HUP
start() { id=$((id + 1)); a shell am start -W -n $P/bakenative.app.biometrics.BiometricsProbeActivity --es id $id --es call "$1" --es pin "${2:-default}" > /dev/null; }
answer() { # waits up to $1 s for the answer of the last call
  local i=0; while [ $i -lt "$1" ]; do
    local line; line=$(a logcat -d -s BioProbe:I | tr -d '\r' | sed -n "s/.*#$id //p" | tail -1)
    [ -n "$line" ] && { echo "$line"; return; }; sleep 1; i=$((i + 1))
  done; echo "NO ANSWER in $1 s"
}
check() { # <step> <wanted, a pattern> <answer>
  n=$((n + 1)); case "$3" in $2) say "pass  $1: $3" ;; *) bad=$((bad + 1)); say "FAIL  $1: wanted $2, got $3" ;; esac
}
ask() { start "$2"; check "$1" "$3" "$(answer 10)"; }
finger() { a emu finger touch "$1" > /dev/null; sleep 0.4; a emu finger remove > /dev/null; sleep 0.8; }
prompt() { start authenticate "$1"; sleep 2; }
picture() { a exec-out screencap -p > "$O/$1.png"; }
tap() { # taps the first button whose text matches
  a shell uiautomator dump /sdcard/bio.xml > /dev/null 2>&1; local at
  at=$(a shell cat /sdcard/bio.xml | tr '>' '\n' | grep -iE "text=\"($1)\"" | head -1 | sed -nE 's/.*bounds="\[([0-9]+),([0-9]+)\]\[([0-9]+),([0-9]+)\]".*/\1 \2 \3 \4/p')
  a shell rm -f /sdcard/bio.xml; [ -n "$at" ] || return 1
  set -- $at; a shell input tap $((($1 + $3) / 2)) $((($2 + $4) / 2)); sleep 2
}

[ "$(a shell getprop ro.kernel.qemu | tr -d '\r')" = 1 ] || { echo "not an emulator"; trap - EXIT; exit 2; }
say "API $(a shell getprop ro.build.version.sdk | tr -d '\r'), $(shasum -a 256 "$APK" | cut -c1-64)"
unlocked || { echo "this emulator has a screen lock, take another one"; trap - EXIT; exit 2; }
a logcat -c; a install -r -t "$APK" > /dev/null || exit 2
a shell dumpsys package $P | grep -E 'USE_(BIOMETRIC|FINGERPRINT)' | sort -u | tee "$O/permissions.txt"
check "the app has USE_BIOMETRIC only" 0 "$(grep -c USE_FINGERPRINT "$O/permissions.txt")"
a shell input keyevent KEYCODE_WAKEUP; a shell wm dismiss-keyguard

ask "no fingerprint, isAvailable" isAvailable true
ask "no fingerprint, isEnrolled" isEnrolled false
prompt default; check "no fingerprint, authenticate" "*code=notEnrolled*" "$(answer 10)"

locked=1; a shell locksettings set-pin $PIN > /dev/null
a shell am start -W -a android.settings.FINGERPRINT_ENROLL > /dev/null; sleep 2
a shell input text $PIN; a shell input keyevent KEYCODE_ENTER; sleep 2
for _ in 1 2 3; do tap 'next|more|agree|i agree|continue' || break; done
for _ in 1 2 3 4 5 6 7 8; do finger 1; done; sleep 2; picture enrolled; tap 'done'
start isEnrolled
if [ "$(answer 10)" != true ]; then
  say "NOT ENROLLED by the script. By hand, within 5 minutes: Settings > Security > Fingerprint, PIN $PIN, Next, then"
  say "  adb -s $S emu finger touch 1; adb -s $S emu finger remove     again and again until 'Fingerprint added', Done"
  for _ in $(seq 1 60); do sleep 5; a shell cmd fingerprint > /dev/null 2>&1; a shell dumpsys fingerprint | grep -qE '"count":[1-9]' && break; done
fi

ask "one fingerprint, isAvailable" isAvailable true
ask "one fingerprint, isEnrolled" isEnrolled true
prompt default; picture prompt; finger 1; check "default options, the enrolled finger" "*success=true*" "$(answer 10)"
prompt true; finger 1; check "fingerprint only, the enrolled finger" "*success=true*" "$(answer 10)"
prompt false; picture pin-request; check "an explicit request for the PIN" "*code=unavailable*" "$(answer 10)"
prompt default; finger 2; picture wrong-finger; finger 1; check "one wrong finger, then the enrolled one" "*success=true*" "$(answer 10)"
prompt default; for _ in 1 2 3 4 5; do finger 2; done; picture lockout; check "five wrong fingers" "*code=lockout*" "$(answer 12)"
prompt default; check "right after that, a new call" "*code=lockout*" "$(answer 10)"

a logcat -d -b crash > "$O/crash.txt"; a logcat -d -v time > "$O/logcat.txt"
check "no crash" 0 "$(grep -c "$P" "$O/crash.txt")"
unlock; check "the screen lock is removed" 0 $?
[ $bad = 0 ] && say "OK ($n checks)" || say "FAILED ($bad of $n checks)"
[ $bad = 0 ]
