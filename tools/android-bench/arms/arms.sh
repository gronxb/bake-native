#!/usr/bin/env bash
# arms.sh <adb serial> 1 | 2 | 3 | 4   from the root of a clean checkout, API 29 or newer (3 also on 28). Builds, installs, measures and prints the table.
#   1  the code before the change, in an app with minSdk 29 against one with minSdk 28
#   2  the change against the code before it, and the change without the keep rule for com.bakenative.newer (never to ship)
#   3  the change against plain Android's StaticLayout and TextView, on API 28 and then on API 34: no verdict, only ratios
#   4  the change against the code before it, for the rows the first bench left open: measuring and list labels
# 1, 2 and 4 also measure a second app with the first one's code: the control.
#
# 3, fixed before the first run: 15 starts; in each the median of 15 samples of 100 texts after 30 to warm up, the three ways in turn.
# A ratio on API 28 of more than 1.5 times the one on API 34 becomes an issue. About 3 minutes for each device.
# 1, 2 and 4, fixed before the first run: 40 rounds; in each round every app starts once in a new process, in a rotating order that turns
# round every second time. A process warms up with 30 samples for each row and takes the median of 15 (4: 40 and 31). One sample is 100
# paragraphs, so some milliseconds (4: see MeasureArms.kt). The answer is the median of the 40 differences to "base", with its 95 % range (14th to 27th).
# A row whose control range is wider than 3 points, or whose control median is more than 1 % from zero, cannot answer. Limit: 3 %.
# Needs no Rust and no Hermes. About 5 minutes to build, then about 10 s for each start: 20 minutes for 1 and 4, 27 for 2.
set -eu
[ $# = 2 ] && [ -z "$(git status --porcelain)" ] || { sed -n 2p "$0"; echo "the checkout must be clean"; exit 1; }
. tools/android-ime-probe/scales.sh; A="adb -s $1"; need_normal_scales
SERIAL=$1; EXPERIMENT=$2; BASE=31b367050; HEAD=9f32e0758; BENCH=TextArms
case $EXPERIMENT in 1 | 2) ;; 3) BENCH=TextYardstick ;; 4) BENCH=MeasureArms ;; *) sed -n 2,6p "$0"; exit 1 ;; esac
w() { command -v cygpath >/dev/null && cygpath -m "$1" || echo "$1"; }
HERE=$(w "$(cd "$(dirname "$0")" && pwd)"); ROOT=$(w "$PWD"); O=$ROOT/build/android-arms; mkdir -p "$O"
clean() { for s in base head; do git worktree remove --force "$O/src-$s" 2>/dev/null || true; done; }
trap clean EXIT; clean
gradle() { local log=$1; shift; sh "$@" --console=plain >"$log" 2>&1 || { grep -aE "^e: |error:|FAILED|went wrong" -A3 "$log" | head -30; echo "see $log"; exit 1; }; }

library() { # <name> <commit> <version>: the AAR of a commit, with the bench in it
  local src=$O/src-$1
  [ -d "$src" ] || git worktree add --quiet --detach "$src" "$2"
  cp "$HERE/TextArms.kt" "$HERE/MeasureArms.kt" "$src/native/android/bakenative/src/main/kotlin/com/bakenative/"
  gradle "$O/library-$3.log" "$src/native/android/gradlew" --project-dir "$src/native/android" -Pbakenative.runtimeAar=true \
    "-Pbakenative.maven=$O/maven" "-Pbakenative.version=$3" :bakenative:publishReleasePublicationToBakenativeRepository
  echo "library $3: $2"
}
app() { # <arm> <library version> <min sdk>
  local app=$O/app-$1
  rm -rf "$app"; cp -r tools/android-api/consumer "$app"; cp "$HERE/MainActivity.java" "$app/src/main/java/com/bakenative/consumer/"
  [ $BENCH = TextArms ] || sed -i.bak "s/TextArms;/$BENCH;/; s/TextArms\.report/$BENCH.report/" "$app/src/main/java/com/bakenative/consumer/MainActivity.java"
  node tools/android-bench/app.mjs "$app" "$3"
  sed -i.bak "s/^    defaultConfig {/    defaultConfig {\n        applicationId = \"com.bakenative.arm.$1\"/" "$app/build.gradle.kts"
  grep -q "arm.$1" "$app/build.gradle.kts"
  gradle "$O/app-$1.log" native/android/gradlew --project-dir "$app" "-Pbakenative.maven=$O/maven" "-Pbakenative.version=$2" "-Pout=$app/out" assembleRelease
  cp "$(find "$app/out/outputs/apk" -name '*.apk')" "$O/$1.apk"; echo "app $1: library $2, minSdk $3"
}

rm -rf "$O/maven"
if [ "$EXPERIMENT" = 3 ]; then
  git worktree add --quiet --detach "$O/src-head" $HEAD
  cp "$HERE/TextYardstick.kt" "$O/src-head/native/android/bakenative/src/main/kotlin/com/bakenative/"
  library head $HEAD 0.0.0-yardstick; app yardstick 0.0.0-yardstick 28
  node "$HERE/yardstick.mjs" "$SERIAL" "$O" "$(adb -s "$SERIAL" shell getprop ro.product.model | tr -d '\r')"; exit
fi
library base $BASE 0.0.0-base
app base 0.0.0-base 29; app same 0.0.0-base 29
if [ "$EXPERIMENT" = 1 ]; then
  app min28 0.0.0-base 28; ARMS="base same min28"
elif [ "$EXPERIMENT" = 4 ]; then
  library head $HEAD 0.0.0-head; app head 0.0.0-head 29; ARMS="base same head"
else
  library head $HEAD 0.0.0-head; app head 0.0.0-head 29
  rules=$O/src-head/native/android/bakenative/consumer-rules.pro
  grep -v "com.bakenative.newer" "$rules" >"$O/rules"; if cmp -s "$O/rules" "$rules"; then echo "no keep rule found"; exit 1; fi; cp "$O/rules" "$rules"
  library head $HEAD 0.0.0-nokeep; app nokeep 0.0.0-nokeep 29; ARMS="base same head nokeep"
fi
node "$HERE/arms.mjs" "$SERIAL" "$O" "$EXPERIMENT" $ARMS
