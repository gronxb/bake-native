#!/usr/bin/env bash
# likely.dex from Likely.java, for device-cost.sh. Under the lock.
set -euo pipefail; cd "$(dirname "$0")"; export JAVA_HOME=$(/usr/libexec/java_home -v 17); S=~/Library/Android/sdk; J=$S/platforms/$(ls $S/platforms | grep -E '^android-3[5-7]' | head -1)/android.jar; T=$(mktemp -d); trap 'rm -rf "${T:?}"' EXIT
$JAVA_HOME/bin/javac -source 8 -target 8 -nowarn -cp $J -d $T Likely.java 2> /dev/null; $S/build-tools/36.0.0/d8 --min-api 28 --lib $J --output $T $T/Likely.class; cp $T/classes.dex likely.dex; ls -l likely.dex
