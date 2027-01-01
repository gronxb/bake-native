#!/bin/bash
# control.sh <checkout> <label>: one added object for each decoded commit must make the tests fail. Puts the file back.
set -uo pipefail
f=native/android/bakenative/src/main/kotlin/com/bakenative/batch/BakeCommitBatchDecoder.kt
trap 'git -C "$1" checkout -q -- $f' EXIT
( cd "$1" && sed -i 's/^    private val input = BatchInput()$/&\n    @Volatile private var control: Any? = null/; s/^            input.bind(buffer, ops, ints, floats, ids, base, additions)$/&\n            control = Any()/' $f && git diff && test "$(git diff --numstat | cut -f1)" = 2 ) || exit 2
bash "$P/probe.sh" "$1" "$2" 1 testDebugAllocation; code=$?
n=$(cat "$L/$2-1"/xml/testDebugAllocation/*.xml | grep -cE '<failure')
echo "$2: $n failures"; [ $code != 0 ] && [ "$n" -gt 0 ]
