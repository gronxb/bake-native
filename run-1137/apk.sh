#!/usr/bin/env bash
# head.apk for the head c7473903a: ../on667-adc2e2573/head.apk with the new libhermesvm.so and nothing else. No Gradle build: between the two heads only
# tools/build-hermes/intl differs in what the APK holds (checked below). base.apk and main.apk stay as they were. Run after hermes.sh, under the lock.
set -euo pipefail; P=$(cd "$(dirname "$0")" && pwd); OLD=$P/../on667-adc2e2573; HEAD=c7473903a4c1f2031dac053a285d50f4fcc9e2c7; B=~/Library/Android/sdk/build-tools/36.0.0; L=lib/arm64-v8a/libhermesvm.so
export JAVA_HOME=$(/usr/libexec/java_home -v 17); [ ! -e $P/head.apk ] || { echo 'head.apk is there already'; exit 2; }
[ "$(cat $P/lib/head.txt)" = $HEAD ] && (cd $P/lib && shasum -a 256 -c sha256.txt) || { echo 'no library of the head'; exit 2; }
(cd $OLD && shasum -a 256 -c on667.sha256 > /dev/null) || { echo 'the old folder is not whole'; exit 2; }
git -C ~/bn-evidence/wt-1137 diff --name-only adc2e2573 $HEAD | grep -vE '^(tools/build-hermes/intl/|docs/|native/android/bakenative/src/test/)' && { echo 'the heads differ in more than Hermes'; exit 2; }
T=$(mktemp -d); trap 'rm -rf "${T:?}"' EXIT; mkdir -p $T/lib/arm64-v8a; cp $P/lib/libhermesvm.so $T/$L; touch -t 198101010101 $T/$L
cp $OLD/head.apk $T/x.apk; (cd $T && zip -qX -0 x.apk $L); $B/zipalign -p 4 $T/x.apk $T/head.apk
$B/apksigner sign --ks ~/.android/debug.keystore --ks-pass pass:android $T/head.apk; $B/apksigner verify $T/head.apk; $B/zipalign -c -p 4 $T/head.apk
python3 -I $P/same.py $OLD/head.apk $T/head.apk $L; python3 -I $P/same.py $P/base.apk $T/head.apk $L classes.dex assets/dexopt/baseline.prof assets/dexopt/baseline.profm
[ "$(unzip -p $T/head.apk $L | shasum -a 256 | cut -d' ' -f1)" = "$(cut -d' ' -f1 $P/lib/sha256.txt)" ] || { echo 'another libhermesvm.so'; exit 1; }
cp $T/head.apk $P/; cd $P; shasum -a 256 $(sed 's/^[^ ]*  //' $OLD/on667.sha256) > on667.sha256; cat on667.sha256; echo "built 1 of 1"
