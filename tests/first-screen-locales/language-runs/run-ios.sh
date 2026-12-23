#!/bin/sh
# Runs every case of README.md on one booted simulator: run-ios.sh <UDID> <output folder>
# The app gets its language from launch arguments, so the simulator's own language stays.
set -eu
udid="$1"; out="$2"; app=com.bakenative.examples.brownfield
mkdir -p "$out"

docs="$(xcrun simctl get_app_container "$udid" "$app" data)/Documents"
rm -f "$out/baked.txt"
failed=0
# After start the app writes whether JavaScript took over a baked screen ("adopted") or opened the
# screen itself ("mounted"), and the baked file. One exists in the first language of the list only.
baked_or_js() { # <case> <baked|js>
  phase="$(plutil -extract phase raw "$docs/bake-e2e.json" || echo none)"
  file="$(plutil -extract bundleFrame raw "$docs/bake-e2e.json" || echo none)"
  want="mounted "; [ "$2" = js ] || want="adopted frame.baked"
  verdict=ok; [ "$phase $file" = "$want" ] || { verdict=WRONG; failed=1; }
  echo "$1: $phase, baked file '$file', expected $2: $verdict" | tee -a "$out/baked.txt"
}

shot() { # <case> <first|started> <seconds> <launch arguments...>
  name="$1"; part="$2"; wait="$3"; shift 3
  xcrun simctl terminate "$udid" "$app" >/dev/null 2>&1 || true
  xcrun simctl launch "$udid" "$app" -BakeE2ENoTransitions 1 "$@" >/dev/null
  sleep "$wait"
  xcrun simctl io "$udid" screenshot "$out/$name-$part.png" >/dev/null 2>&1
  echo "$name $part"
}
both() { # <case> <baked|js> <launch arguments...>
  name="$1"; kind="$2"; shift 2
  # Only a baked screen can be held: without one, JavaScript draws the first frame.
  [ "$kind" = js ] || shot "$name" first 5 "$@" -BakeHydration manual
  rm -f "$docs/bake-e2e.json"
  shot "$name" started 6 "$@"
  baked_or_js "$name" "$kind"
}

rtl="-AppleTextDirection YES -NSForceRightToLeftWritingDirection YES"
both 1-english-ko-en js -BakeE2EOpen lang-ko-en -AppleLanguages "(en)" -AppleLocale en_US
both 2-arabic-en-ar js -BakeE2EOpen lang-en-ar -AppleLanguages "(ar)" -AppleLocale ar_EG
both 3-arabic-en baked -BakeE2EOpen lang-en -AppleLanguages "(ar)" -AppleLocale ar_EG
# The same as a host app that is itself translated into Arabic.
both 2b-arabic-host-en-ar js -BakeE2EOpen lang-en-ar -AppleLanguages "(ar)" -AppleLocale ar_EG $rtl
both 3b-arabic-host-en baked -BakeE2EOpen lang-en -AppleLanguages "(ar)" -AppleLocale ar_EG $rtl
xcrun simctl terminate "$udid" "$app" >/dev/null 2>&1 || true
ls "$out"
exit "$failed"
