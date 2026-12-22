#!/usr/bin/env bash
# arms.sh <adb serial> 1 | 2   from the root of a clean checkout, API 29 or newer. Builds, installs, measures and prints the table.
#   1  the code before the change, in an app with minSdk 29 against one with minSdk 28
#   2  the change against the code before it, and the change without the keep rule for com.bakenative.newer (never to ship)
# Both also measure a second app with the first one's code: the control.
#
# Fixed before the first run: 40 rounds; in each round every app starts once in a new process, in a rotating order that turns
# round every second time. A process warms up with 30 samples for each row and takes the median of 15. One sample is 100
# paragraphs, so some milliseconds. The answer is the median of the 40 differences to "base", with its 95 % range (14th to 27th).
# A row whose control range is wider than 3 points, or whose control median is more than 1 % from zero, cannot answer. Limit: 3 %.
# Needs no Rust and no Hermes. About 5 minutes to build, then about 10 s for each start: 20 minutes for 1, 27 for 2.
set -eu
[ $# = 2 ] && [ -z "$(git status --porcelain)" ] || { sed -n 2p "$0"; echo "the checkout must be clean"; exit 1; }
SERIAL=$1; EXPERIMENT=$2; BASE=31b367050; HEAD=9f32e0758
w() { command -v cygpath >/dev/null && cygpath -m "$1" || echo "$1"; }
HERE=$(w "$(cd "$(dirname "$0")" && pwd)"); ROOT=$(w "$PWD"); O=$ROOT/build/android-arms; mkdir -p "$O"
clean() { for s in base head; do git worktree remove --force "$O/src-$s" 2>/dev/null || true; done; }
trap clean EXIT; clean
gradle() { local log=$1; shift; sh "$@" --console=plain >"$log" 2>&1 || { grep -aE "^e: |error:|FAILED|went wrong" -A3 "$log" | head -30; echo "see $log"; exit 1; }; }

library() { # <name> <commit> <version>: the AAR of a commit, with the bench in it
  local src=$O/src-$1
  [ -d "$src" ] || git worktree add --quiet --detach "$src" "$2"
  cp "$HERE/TextArms.kt" "$src/native/android/bakenative/src/main/kotlin/com/bakenative/"
  gradle "$O/library-$3.log" "$src/native/android/gradlew" --project-dir "$src/native/android" -Pbakenative.runtimeAar=true \
    "-Pbakenative.maven=$O/maven" "-Pbakenative.version=$3" :bakenative:publishReleasePublicationToBakenativeRepository
  echo "library $3: $2"
}
app() { # <arm> <library version> <min sdk>
  local app=$O/app-$1
  rm -rf "$app"; cp -r tools/android-api/consumer "$app"; cp "$HERE/MainActivity.java" "$app/src/main/java/com/bakenative/consumer/"
  node tools/android-bench/app.mjs "$app" "$3"
  sed -i.bak "s/^    defaultConfig {/    defaultConfig {\n        applicationId = \"com.bakenative.arm.$1\"/" "$app/build.gradle.kts"
  grep -q "arm.$1" "$app/build.gradle.kts"
  gradle "$O/app-$1.log" native/android/gradlew --project-dir "$app" "-Pbakenative.maven=$O/maven" "-Pbakenative.version=$2" "-Pout=$app/out" assembleRelease
  cp "$(find "$app/out/outputs/apk" -name '*.apk')" "$O/$1.apk"; echo "app $1: library $2, minSdk $3"
}

rm -rf "$O/maven"; library base $BASE 0.0.0-base
app base 0.0.0-base 29; app same 0.0.0-base 29
if [ "$EXPERIMENT" = 1 ]; then
  app min28 0.0.0-base 28; ARMS="base same min28"
else
  library head $HEAD 0.0.0-head; app head 0.0.0-head 29
  rules=$O/src-head/native/android/bakenative/consumer-rules.pro
  grep -v "com.bakenative.newer" "$rules" >"$O/rules"; if cmp -s "$O/rules" "$rules"; then echo "no keep rule found"; exit 1; fi; cp "$O/rules" "$rules"
  library head $HEAD 0.0.0-nokeep; app nokeep 0.0.0-nokeep 29; ARMS="base same head nokeep"
fi
node "$HERE/arms.mjs" "$SERIAL" "$O" "$EXPERIMENT" $ARMS
