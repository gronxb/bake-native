#!/bin/sh
# Runs every case of README.md on one booted simulator: run-ios.sh <UDID> <output folder>
# The app gets its language from launch arguments, so the simulator's own language stays.
set -eu
udid="$1"; out="$2"; app=com.bakenative.examples.brownfield
mkdir -p "$out"

shot() { # <case> <first|started> <seconds> <launch arguments...>
  name="$1"; part="$2"; wait="$3"; shift 3
  xcrun simctl terminate "$udid" "$app" >/dev/null 2>&1 || true
  xcrun simctl launch "$udid" "$app" -BakeE2ENoTransitions 1 "$@" >/dev/null
  sleep "$wait"
  xcrun simctl io "$udid" screenshot "$out/$name-$part.png" >/dev/null 2>&1
  echo "$name $part"
}
both() { # <case> <launch arguments...>
  name="$1"; shift
  shot "$name" first 5 "$@" -BakeHydration manual
  shot "$name" started 6 "$@"
}

rtl="-AppleTextDirection YES -NSForceRightToLeftWritingDirection YES"
both 1-english-ko-en -BakeE2EOpen lang-ko-en -AppleLanguages "(en)" -AppleLocale en_US
both 2-arabic-en-ar -BakeE2EOpen lang-en-ar -AppleLanguages "(ar)" -AppleLocale ar_EG
both 3-arabic-en -BakeE2EOpen lang-en -AppleLanguages "(ar)" -AppleLocale ar_EG
# The same as a host app that is itself translated into Arabic.
both 2b-arabic-host-en-ar -BakeE2EOpen lang-en-ar -AppleLanguages "(ar)" -AppleLocale ar_EG $rtl
both 3b-arabic-host-en -BakeE2EOpen lang-en -AppleLanguages "(ar)" -AppleLocale ar_EG $rtl
xcrun simctl terminate "$udid" "$app" >/dev/null 2>&1 || true
ls "$out"
