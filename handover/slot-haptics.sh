#!/usr/bin/env bash
# The haptics branch, in the slot, after PR A. One Gradle lane: compile, red (old code, new tests), all tests, public API, Lint, dex after R8.
# Results: slot-haptics/summary.txt; the last line is "slot-haptics: done". DRY=1 only checks what it needs.
HEAD_H=d95f0b890f45aa79183a363d212da794e5554bcb; CORE_OLD=d0aca8f5b460ce6e6e637b2e86ea56bd1ff4220c; MODULE_RED=c3f7560b1c448564c2ce1813db9161abb21aeab1
R=$RUN; W=$WORKTREES/bake-native-488; OUT=$R/slot-haptics; START_GB=45; STOP_GB=30
[ -d "$OUT" ] && mv "$OUT" "$OUT.$(date +%H%M%S)"; mkdir -p "$OUT"; cd "$W" || exit 1
source <(sed -n '/^free()/p;/^say()/p;/^step()/,/^}/p;/^count()/,/^}/p' $R/slot-557.sh)
GRADLE() { sh native/android/gradlew --project-dir native/android --init-script $RUN/forks.init.gradle --console=plain "$@"; }
K=native/android/bakenative/src/main/kotlin/com/bakenative/BakeViewHostModules.kt
[ -z "$(git status --porcelain)" ] && [ "$(git rev-parse fix/android-28-haptics)" = $HEAD_H ] || { say "FAIL wrong commit or not clean"; exit 1; }
[ "$(free)" -ge $START_GB ] || { say "FAIL needs $START_GB GB free, have $(free)"; exit 1; }
[ -z "${DRY:-}" ] || { say "dry run: ready"; exit 0; }
git switch -q fix/android-28-haptics || exit 1
say "head $HEAD_H, $(free) GB free"
if step compile 0 GRADLE :bakenative:compileDebugKotlin :bakenative:compileReleaseKotlin :bakenative:compileDebugUnitTestKotlin; then
  say "COMPILED $HEAD_H"
  git show $CORE_OLD:$K > $K
  step red red GRADLE :bakenative:testDebugUnitTest --tests '*BakeHapticsTest' --continue; count red
  grep -q "^e: " "$OUT/red.log" && say "FAIL red run did not compile"
  grep -aoE "BakeHapticsTest > .*FAILED" "$OUT/red.log" | sort -u | tee -a "$OUT/summary.txt"
  say "expected red: 3 of 6 (both Android 9 tests, anotherFailureReachesJavaScript)"
  git checkout -q HEAD -- $K
  M=registry/modules/haptics; MODULE() { node tools/registry-module-tests.ts --target android --module haptics; }
  counted() { node -e 'const fs=require("fs"),d="native/android/registry-modules/build/test-results/testDebugUnitTest";for(const f of fs.readdirSync(d).filter(f=>/Haptics.*xml$/.test(f)))console.log("     "+process.argv[1]+": "+/tests="\d+" skipped="\d+" failures="\d+" errors="\d+"/.exec(fs.readFileSync(d+"/"+f,"utf8"))[0])' $1 2>&1 | tail -1 | tee -a "$OUT/summary.txt"; }
  git show $MODULE_RED:$M/Haptics.kt > $M/Haptics.kt; git show $MODULE_RED:$M/HapticsTest.kt > $M/HapticsTest.kt
  step module-red red MODULE; counted module-red
  grep -q "^e: " "$OUT/module-red.log" && say "FAIL module-red did not compile"
  grep -aoE "HapticsTest > .*FAILED" "$OUT/module-red.log" | sort -u | tee -a "$OUT/summary.txt"
  say "expected module-red: 2 of 8 (both Android 9 tests)"
  git checkout -q HEAD -- $M
  step module-green 0 MODULE; counted module-green
  step all-tests 0 GRADLE :bakenative:testDebugUnitTest --continue; count all-tests
  step public-api 0 bash $R/kapi.sh
  step lint 0 node tools/check-android-api.ts; grep -A9 "^Android API levels" "$OUT/lint.log" | cut -c1-200 | tee -a "$OUT/summary.txt"
  step dex 0 node tools/check-android-dex.ts; grep -a "^Android dex\|problems\." "$OUT/dex.log" | tee -a "$OUT/summary.txt"
fi
say "tree: $(git status --porcelain | wc -l) changed files, $(free) GB free"
git switch -q fix/android-28-text-and-touch; say "slot-haptics: done"
