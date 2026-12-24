#!/bin/sh
# build.sh: Fling.java and Screen.java -> fling.jar (dex) with the installed SDK
set -eu; cd "$(dirname "$0")"; sdk="${ANDROID_HOME:?}"; plat=$(ls -d "$sdk"/platforms/android-3[0-9]* | sort -V | tail -1); bt=$(ls -d "$sdk"/build-tools/* | sort -V | tail -1)
rm -rf classes; mkdir classes; javac -source 11 -target 11 -Xlint:-options -cp "$plat/android.jar" -d classes Fling.java Screen.java; "$bt/d8" --min-api 28 --output fling.jar classes/*.class; shasum -a 256 fling.jar
