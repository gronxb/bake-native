#!/bin/sh
# Runs every case of README.md on one device with Android 13 or later:
#   run-android.sh <adb serial> <output folder>
# The language is set for this app only and taken back at the end; the device's own stays.
set -eu
serial="$1"; out="$2"; app=com.bakenative.examples.brownfield
here="$(cd "$(dirname "$0")" && pwd)"
files="/sdcard/Android/data/$app/files/e2e"
mkdir -p "$out"
rm -f "$out/baked.txt" "$out/languages.txt"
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

failed=0
# The host logs whether it drew a baked screen before JavaScript ("first frame committed") or opened
# none ("mounting from JS"). A baked screen exists in the first language of the list only.
baked_or_js() { # <case> <first|started> <baked|js>
  pid="$(a shell pidof "$app" | tr -d '\r')"
  log="$(a logcat -d --pid="$pid" -s BakeNative:D bn:V)"
  baked="$(printf '%s\n' "$log" | grep -c 'first frame committed' || true)"
  js="$(printf '%s\n' "$log" | grep -c 'mounting from JS' || true)"
  want="1 0"; [ "$3" = baked ] || want="0 1"
  verdict=ok; [ "$baked $js" = "$want" ] || { verdict=WRONG; failed=1; }
  echo "$1 $2: baked screens $baked, opened from JavaScript $js, expected $3: $verdict" | tee -a "$out/baked.txt"
}

shot() { # <case> <first|started> <baked|js> <bundle> <seconds> <extras...>
  name="$1"; part="$2"; kind="$3"; bundle="$4"; wait="$5"; shift 5
  a shell am force-stop "$app"
  a shell am start -W -n "$app/$app.CatalogActivity" --es bundle "e2e/$bundle" \
    --es BakeE2ENoTransitions 1 --es BakeE2ENoPrewarm 1 --ez clearFrames true "$@" >/dev/null
  sleep "$wait"
  a exec-out screencap -p > "$out/$name-$part.png"
  baked_or_js "$name" "$part" "$kind"
}
both() { # <case> <language> <bundle> <baked|js>
  language "$2"
  echo "$1: $(a shell "cmd locale get-app-locales $app" | tr -d '\r')" | tee -a "$out/languages.txt"
  # Only a baked screen can be held: without one, JavaScript draws the first frame.
  [ "$4" = js ] || shot "$1" first "$4" "$3" 5 --es BakeHydration manual
  shot "$1" started "$4" "$3" 6
}

both 1-english-ko-en en-US lang-ko-en js
both 2-arabic-en-ar ar-EG lang-en-ar js
both 3-arabic-en ar-EG lang-en baked
ls "$out"
exit "$failed"
