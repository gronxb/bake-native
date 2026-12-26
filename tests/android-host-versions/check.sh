#!/usr/bin/env bash
# From a clean checkout: bash tests/android-host-versions/check.sh preflight|pack|consume
# Set GRADLE_8_BIN and GRADLE_9_BIN to installed gradle executables if outside the wrapper cache.
# The runtime and consumer use different Gradle versions. Neither starts a wrapper or SDK installer.
set -euo pipefail
cd "$(dirname "$0")/../.."
phase=${1:-preflight}
case "$phase" in preflight|pack|consume) ;; *) echo 'expected preflight, pack or consume' >&2; exit 2 ;; esac
sha=$(git rev-parse HEAD)
version="0.0.0-host-$sha"
maven="$PWD/.bake-check/host-versions/$sha/maven"
artifact="$maven/com/bakenative/bakenative/$version/bakenative-$version"
cache=${GRADLE_USER_HOME:-"$HOME/.gradle"}
export ANDROID_HOME=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-"$HOME/Library/Android/sdk"}}
export ANDROID_NDK_ROOT=${ANDROID_NDK_ROOT:-${ANDROID_NDK_HOME:-"$ANDROID_HOME/ndk/28.2.13676358"}}
export BAKE_HERMES_ARTIFACTS=${BAKE_HERMES_ARTIFACTS:-"$PWD/native/hermes/artifacts"}
export CARGO_NET_OFFLINE=true
common=(--offline --no-daemon --no-configuration-cache --console=plain -Pandroid.builder.sdkDownload=false
    "-Pbakenative.maven=$maven" "-Pbakenative.version=$version")
missing=0
need() {
    if [[ ! -f "$1" ]]; then printf 'Not installed: %s\n' "$2" >&2; missing=1; fi
}
gradle_bin() {
    local path
    for path in "$cache"/wrapper/dists/gradle-"$1"-*/*/gradle-"$1"/bin/gradle; do
        if [[ -x "$path" ]]; then printf '%s\n' "$path"; return; fi
    done
}
plugin() {
    local path
    for path in "$cache/caches/modules-2/files-2.1/$1/$2/$3"/*/*.jar; do
        if [[ -f "$path" ]]; then return; fi
    done
    printf 'Not cached: %s:%s:%s\n' "$1" "$2" "$3" >&2
    missing=1
}
consumer=${GRADLE_8_BIN:-$(gradle_bin 8.7)}
producer=${GRADLE_9_BIN:-$(gradle_bin 9.8.0)}
printf 'Source %s, %s\n' "$sha" "$phase"
need "$ANDROID_HOME/platforms/android-35/android.jar" 'Android platform 35'
need "$ANDROID_HOME/build-tools/34.0.0/aapt2" 'Android build tools 34.0.0'
need "$consumer" 'Gradle 8.7 (or set GRADLE_8_BIN to a compatible installed 8.x)'
plugin com.android.tools.build gradle 8.6.1
plugin org.jetbrains.kotlin kotlin-gradle-plugin 2.0.21
if [[ $phase != consume ]]; then
    if [[ ! -f "$ANDROID_HOME/platforms/android-37.0/android.jar" ]]; then
        need "$ANDROID_HOME/platforms/android-37/android.jar" 'Android platform 37 for the producer'
    fi
    need "$ANDROID_NDK_ROOT/source.properties" 'NDK for the producer'
    need "$BAKE_HERMES_ARTIFACTS/android/arm64-v8a/static/libbakehermes.a" 'arm64 static Hermes'
    need "$producer" 'Gradle 9.8.0'
    plugin com.android.tools.build gradle 9.4.1
fi
if ((missing)); then exit 2; fi
if [[ $phase == preflight ]]; then echo 'Local prerequisites found. Full dependency resolution happens offline.'; exit 0; fi

if [[ $phase == pack ]]; then
    node tools/build-android-aar/build.ts --abis arm64-v8a --version "$version" --no-publish
    "$producer" -p native/android "${common[@]}" -Pbakenative.runtimeAar=true -Pbakenative.abis=arm64-v8a \
        :bakenative:publishReleasePublicationToBakenativeRepository
fi
for ext in aar pom module; do
    test -s "$artifact.$ext"
    shasum -a 256 "$artifact.$ext"
done
unzip -Z1 "$artifact.aar" | grep -Fx 'jni/arm64-v8a/libbakenative.so'
unzip -p "$artifact.aar" META-INF/com/android/build/gradle/aar-metadata.properties
if [[ $phase == pack ]]; then exit 0; fi

"$consumer" --offline --version
host=("$consumer" -p tests/android-host-versions "${common[@]}")
"${host[@]}" dependencies --configuration releaseRuntimeClasspath
"${host[@]}" checkReleaseAarMetadata compileReleaseKotlin assembleRelease
out=tests/android-host-versions/build/outputs
test -s "$out/mapping/release/mapping.txt"
unzip -Z1 "$out"/apk/release/*-release-unsigned.apk | grep -Fx 'lib/arm64-v8a/libbakenative.so'
echo 'PASS: host compiled and R8 packaged the runtime for arm64-v8a'
