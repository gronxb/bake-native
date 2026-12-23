#!/bin/sh
# Runs every case of README.md on one device with Android 13 or later:
#   run-android.sh <adb serial> <output folder>
# The language is set for this app only and taken back at the end; the device's own stays.
set -eu
serial="$1"; out="$2"; app=com.bakenative.examples.brownfield
here="$(cd "$(dirname "$0")" && pwd)"
files="/sdcard/Android/data/$app/files/e2e"
mkdir -p "$out"
a() { adb -s "$serial" "$@"; }
language() { a shell "cmd locale set-app-locales $app --locales '$1'"; }

sdk="$(a shell getprop ro.build.version.sdk | tr -d '\r')"
[ "$sdk" -ge 33 ] || { echo "API $sdk: a language per app needs API 33" >&2; exit 1; }
trap 'language ""; a shell am force-stop "$app"' EXIT

for n in ko-en en-ar en; do
  [ -f "$here/$n/dist/android/app.hbc" ] || { echo "$n is not built for android (README.md, step 2)" >&2; exit 1; }
  # `adb push` may not create folders here on Android 14, so all of them are made first.
  a shell "rm -rf $files/lang-$n && mkdir -p $(cd "$here/$n/dist/android" && find . -type d | sed "s,^,$files/lang-$n/," | tr "\n" " ")"
  a push "$here/$n/dist/android/." "$files/lang-$n/" >/dev/null
done

shot() { # <case> <first|started> <bundle> <seconds> <extras...>
  name="$1"; part="$2"; bundle="$3"; wait="$4"; shift 4
  a shell am force-stop "$app"
  a shell am start -W -n "$app/$app.CatalogActivity" --es bundle "e2e/$bundle" \
    --es BakeE2ENoTransitions 1 --ez clearFrames true "$@" >/dev/null
  sleep "$wait"
  a exec-out screencap -p > "$out/$name-$part.png"
  echo "$name $part"
}
both() { # <case> <language> <bundle>
  language "$2"
  echo "$1: $(a shell "cmd locale get-app-locales $app" | tr -d '\r')" | tee -a "$out/languages.txt"
  shot "$1" first "$3" 5 --es BakeHydration manual
  shot "$1" started "$3" 6
}

both 1-english-ko-en en-US lang-ko-en
both 2-arabic-en-ar ar-EG lang-en-ar
both 3-arabic-en ar-EG lang-en
ls "$out"
