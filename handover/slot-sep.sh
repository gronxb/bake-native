#!/usr/bin/env bash
# RTL separators in the slot: 1. the new tests red on the drawing of 8d050873d, 2. green, 3. all tests, 4. API list, Lint.
source <(sed -n '/^W=/,/^free()/p;/^step()/,/^}/p;/^count()/,/^}/p' $RUN/slot-a.sh)
START_GB=45; STOP_GB=30; source <(sed -n "/^step()/,/^}/p;/^count()/,/^}/p" $RUN/slot-557.sh)
OUT=$RUN/slot-sep; mkdir -p "$OUT"; : >"$OUT/summary.txt"; cd "$W"
say() { echo "$(date +%T) $*" | tee -a "$OUT/summary.txt"; }
git checkout -q fix/android-rtl-font-runs; [ "$(git rev-parse HEAD)" = 702df57fc50ce70ad4440984a1ab4ae5ca07937f ] && [ -z "$(git status --porcelain)" ] || { say "FAIL wrong commit or not clean"; exit 1; }
GRADLE() { sh native/android/gradlew --project-dir native/android --init-script $RUN/forks.init.gradle --console=plain "$@"; }
R=native/android/bakenative/src/main/kotlin/com/bakenative/BakeVisualRuns.kt; T=native/android/bakenative/src/test/kotlin/com/bakenative/BakeBidiSeparatorsTest.kt
say "head $(git rev-parse HEAD)"
[ "$(free)" -ge $START_GB ] || { say "FAIL needs $START_GB GB free, have $(free)"; exit 1; }
[ -z "${DRY:-}" ] || { say "dry run: ready"; exit 0; }
# The proof for the audit: this commit compiles, main code and tests.
step compile 0 GRADLE :bakenative:compileDebugKotlin :bakenative:compileReleaseKotlin :bakenative:compileDebugUnitTestKotlin || { grep -a "^e: " "$OUT/compile.log" | head -20; exit 1; }
trap "git restore --source=HEAD --staged --worktree -- $R $T" EXIT
git show 8d050873d:$R >$R
# The last test uses the new return type of BakeLevels.line and cannot compile on the old code.
node -e 'const fs=require("fs"),p=process.argv[1];let s=fs.readFileSync(p,"utf8");const i=s.indexOf("    /** Within one paragraph a line has");if(i<0)throw 1;fs.writeFileSync(p,s.slice(0,i)+"}\n")' $T || exit 1
step red red GRADLE :bakenative:testDebugUnitTest --tests '*BakeBidiSeparatorsTest' -i; count red
git restore --source=HEAD --staged --worktree -- $R $T
[ -z "$(git status --porcelain)" ] || { say "FAIL not restored"; exit 1; }
# Red counts only when the drawing threw, not when the code did not compile.
grep -q "^e: " "$OUT/red.log" && say "FAIL red run did not compile"
grep -aoE "^e: .*|[0-9]+ failures, the first ones.*|(IllegalArgument|IndexOutOfBounds|ArrayIndexOutOfBounds)Exception.*" "$OUT/red.log" | cut -c1-500 | sort -u | head -12 | tee -a "$OUT/summary.txt"
# Both API levels must show the crash.
grep -aoE "BakeBidiSeparatorsTest > .*(FAILED|PASSED)" "$OUT/red.log" | sort -u | tee -a "$OUT/summary.txt"
step green 0 GRADLE :bakenative:testDebugUnitTest --tests '*BakeBidi*' --tests '*BakeVisualRunsTest' -i; count green
grep -aoE "CR sdk.*" "$OUT/green.log" | sort -u >"$OUT/cr.txt"; say "CR rows $(wc -l <"$OUT/cr.txt")"
step all-tests 0 GRADLE :bakenative:testDebugUnitTest --continue; count all-tests
step public-api 0 bash $RUN/kapi.sh
step lint 0 node tools/check-android-api.ts
say "slot-sep: done"
