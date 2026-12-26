#!/usr/bin/env bash
# The API-level job uses this same consumer. The graph needs the publication, not the native payload.
set -euo pipefail
red=bfa76c7454379746678b8c96b636c8088a5650f0
old="$RUNNER_TEMP/old-runtime"
mkdir -p "$old"
git archive "$red" native/android | tar -x -C "$old"
native/android/gradlew --no-configuration-cache -p "$old/native/android" \
    -Pbakenative.runtimeAar=true -Pbakenative.version=0.0.0-before "-Pbakenative.maven=$old/maven" \
    :bakenative:publishReleasePublicationToBakenativeRepository

check_graph() {
    native/android/gradlew --no-configuration-cache -p tools/android-api/consumer \
        "-Pbakenative.maven=$1" "-Pbakenative.version=$2" "-Pout=$RUNNER_TEMP/check-$2" checkRuntimeKotlin
}

log="$RUNNER_TEMP/control.txt"
if check_graph "$old/maven" 0.0.0-before > "$log" 2>&1; then
    echo "The old runtime unexpectedly passed the Kotlin guard"
    exit 1
fi
cat "$log"
grep -E 'Kotlin 2\.0 host cannot use .*org.jetbrains.kotlin:kotlin-stdlib:2\.2\.21' "$log"
echo "Control rejected the stdlib from $red"
check_graph "$PWD/build/maven" 0.0.0-host
