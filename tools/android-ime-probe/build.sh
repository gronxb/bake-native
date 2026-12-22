#!/usr/bin/env bash
# build.sh   builds build/ime-probe/probe.apk with the SDK tools only (no Gradle). Needs ANDROID_HOME and a JDK.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd); SDK=${ANDROID_HOME:?set ANDROID_HOME}
BT=$(ls -d "$SDK"/build-tools/* | sort -V | tail -1); JAR=$(ls -d "$SDK"/platforms/android-3[5-6]/android.jar | tail -1)
rm -rf build/ime-probe; mkdir -p build/ime-probe/classes; cd build/ime-probe
run() { local t=$1; shift; if [ -e "$BT/$t.bat" ]; then "$BT/$t.bat" "$@"; else "$BT/$t" "$@"; fi; }
run aapt2 compile --dir "$HERE/res" -o res.zip
run aapt2 link -o base.apk res.zip --manifest "$HERE/AndroidManifest.xml" -I "$JAR"
javac -encoding UTF-8 -nowarn --release 11 -cp "$JAR" -d classes "$HERE"/*.java
run d8 --min-api 28 --lib "$JAR" --output . classes/com/bakenative/imeprobe/*.class
jar uf base.apk classes.dex
run zipalign -f 4 base.apk probe.apk
[ -f key.jks ] || keytool -genkeypair -keystore key.jks -storepass android -keypass android -alias a -keyalg RSA -dname CN=probe >/dev/null 2>&1
run apksigner sign --ks key.jks --ks-pass pass:android probe.apk
echo "built build/ime-probe/probe.apk"
