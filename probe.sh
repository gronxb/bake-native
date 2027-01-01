#!/bin/bash
# probe.sh <checkout> <label> <runs> <task> [more Java options]: really runs the task and prints the code cache of each test JVM.
set -uo pipefail
cd "$1" || exit 9; label=$2 runs=$3 task=$4 more=${5:-}; here=$(pwd)
echo "== $label HEAD $(git rev-parse HEAD) native/android $(git rev-parse HEAD:native/android), changed files: $(git status --short --untracked-files=no | wc -l)"
bad=0
for i in $(seq "$runs"); do
  logs=$L/$label-$i; mkdir -p "$logs"; rm -rf "native/android/bakenative/build/test-results"
  start=$SECONDS
  JAVA_TOOL_OPTIONS="$more -XX:+UnlockDiagnosticVMOptions -XX:+PrintCodeCache -XX:+LogVMOutput -XX:LogFile=$logs/%p.log" \
    native/android/gradlew --project-dir native/android --no-daemon --no-build-cache --continue ":bakenative:$task" --rerun > "$logs/gradle.txt" 2>&1
  code=$?; echo "-- $label run $i: gradle exit $code, $((SECONDS-start)) s in all"
  grep -E "^> Task .*:testDebug|^BUILD " "$logs/gradle.txt"
  node tools/ci-gradle-tests.ts native/android ":bakenative:$task" || true
  for d in native/android/bakenative/build/test-results/*/; do
    echo "seconds in the tests of $(basename "$d"): $(cat "$d"TEST-*.xml | grep -oE '<testsuite [^>]*' | grep -oE ' time="[0-9.]+"' | tr -dc '0-9.\n' | awk '{s+=$1} END {print s}')"
  done
  n=0
  for f in "$logs"/*.log; do
    grep -qE "GradleWorkerMain|Gradle Test Executor" "$f" || continue
    n=$((n+1)); echo "test JVM $n: $(grep -ohE "TieredStopAtLevel=1|ReservedCodeCacheSize=[0-9a-zA-Z]+" "$f" | sort -u | tr '\n' ' ')"
    grep -hE "CodeCache( is full|:)|CodeHeap '|Out of space|compilation: (dis|en)abled" "$f" | sort | uniq -c
  done
  echo "test JVMs measured: $n"
  echo "full messages in Gradle output and reports: $(cat "$logs/gradle.txt" native/android/bakenative/build/test-results/*/*.xml | grep -ciE "(CodeCache|CodeHeap.*) is full|Out of space in CodeCache")"
  [ $code = 0 ] || { bad=1; grep -A3 "FAILED$" "$logs/gradle.txt" | cut -c1-260 | head -60; }
  cp -r native/android/bakenative/build/test-results "$logs/xml"
done
exit $bad
