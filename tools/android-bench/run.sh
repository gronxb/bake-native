#!/usr/bin/env bash
# run.sh <base commit> jvm | apk [min sdk]   from the root of a clean checkout of the change (with tools/android-api/consumer).
# apk: an R8 release app with both versions of the text code. Removes its files again. Build the Android libraries
# first (examples/android-brownfield/make.ts --no-run). The app and its folder are in build/android-bench.
set -u; B=$(cd "$(dirname "$0")" && pwd); BASE=$1; MODE=$2; MIN=${3:-29}
[ -z "$(git status --porcelain)" ] || { echo "not clean"; exit 1; }
w() { command -v cygpath >/dev/null && cygpath -m "$1" || echo "$1"; }
M=native/android/bakenative/src/main/kotlin/com/bakenative; T=native/android/bakenative/src/test/kotlin/com/bakenative
clean() { rm -f $M/Old{Lines,Measurer,Drawing}{A,B}.kt $M/TextBench.kt $T/TextBenchJvmTest.kt; git status --porcelain; }
trap clean EXIT
node "$(w "$B/gen.mjs")" "$(w "$PWD")" "$BASE" "$(w "$PWD/$M")" || exit 1; cp "$B/TextBench.kt" $M/
if [ "$MODE" = jvm ]; then
  cp "$B/TextBenchJvmTest.kt" $T/
  sh native/android/gradlew --project-dir native/android --console=plain :bakenative:testDebugUnitTest --tests '*TextBenchJvmTest' -i | grep -E "BENCH|^e: |FAILED|BUILD"
else
  O=$(w "$PWD/build/android-bench/$BASE-$MIN"); rm -rf "$O"; mkdir -p "$O"
  P="-Pbakenative.maven=$O/maven -Pbakenative.version=0.0.0-bench"
  sh native/android/gradlew --project-dir native/android --console=plain -Pbakenative.runtimeAar=true $P :bakenative:publishReleasePublicationToBakenativeRepository | grep -E "^e: |FAILED|BUILD"
  cp -r tools/android-api/consumer "$O/app"; rm -rf "$O/app/src/main/java"; cp -r "$B/app/src/main/java" "$O/app/src/main/"
  node "$(w "$B/app.mjs")" "$O/app" "$MIN" || exit 1
  sh native/android/gradlew --project-dir "$O/app" --console=plain $P "-Pout=$O/build" assembleRelease | grep -E "^e: |error:|FAILED|BUILD"
  find "$O/build/outputs/apk" -name '*.apk'
  echo "adb install -r <apk>; adb shell cmd package compile -m speed -f com.bakenative.consumer; adb shell am start -n com.bakenative.consumer/.MainActivity; adb logcat -s TextBench"
fi
