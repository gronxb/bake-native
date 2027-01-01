#!/bin/bash
# probe.sh <checkout> <label> <runs> [more Java options for every JVM]: runs the allocation tests and prints the code cache of their JVM.
set -uo pipefail
dir=$1 label=$2 runs=$3 more=${4:-}; cd "$dir"; echo "== $label HEAD $(git rev-parse HEAD) tree $(git rev-parse 'HEAD^{tree}') $(git status --short | wc -l) changed files"
bad=0
for i in $(seq "$runs"); do
  logs=$RUNNER_TEMP/$label-$i; mkdir -p "$logs"; rm -rf native/android/bakenative/build/test-results/testDebugAllocation
  start=$SECONDS
  JAVA_TOOL_OPTIONS="$more -XX:+UnlockDiagnosticVMOptions -XX:+PrintCodeCache -XX:+LogVMOutput -XX:LogFile=$logs/%p.log" \
    native/android/gradlew --project-dir native/android --no-daemon --no-build-cache --continue :bakenative:testDebugAllocation --rerun > "$logs/gradle.txt" 2>&1
  code=$?; echo "-- $label run $i: gradle exit $code, $((SECONDS-start)) s"; grep -E "^> Task .*testDebugAllocation|FAILED" "$logs/gradle.txt" | head -20
  node tools/ci-gradle-tests.ts native/android :bakenative:testDebugAllocation
  n=0; for f in $(grep -l "TieredStopAtLevel=1 " "$logs"/*.log); do grep -q "Gradle Test Executor\|GradleWorkerMain" "$f" || continue; n=$((n+1))
    grep -ohE "ReservedCodeCacheSize=[0-9a-zA-Z]+" "$f" | sort | uniq -c; grep -hE "CodeCache( is full|:)|Out of space|compilation: (dis|en)abled" "$f" | sort | uniq -c; done
  echo "test JVMs measured: $n"; [ $n = 1 ] || { ls "$logs"; grep -h -m1 -A1 "<args>\|<command>" "$logs"/*.log | cut -c1-400; }
  grep -hiE "CodeCache is full|Out of space in CodeCache" "$logs/gradle.txt" native/android/bakenative/build/test-results/testDebugAllocation/*.xml | sort | uniq -c | head -4
  [ $code = 0 ] || { bad=1; grep -vE "^Picked up" "$logs/gradle.txt" | grep -m1 -A25 "FAILED$" | cut -c1-300; }
done
exit $bad
