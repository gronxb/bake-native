#!/usr/bin/env bash
# #557 in the slot, both movements in one go. Two lanes side by side:
#   tests  in the #557 worktree: 160 ms (compile, red on PR A's code, green, all tests), then 285 ms (the same); API list, Lint and the device tests as an APK for 160 ms, the default
#   apps   in the main worktree: JS, bundles and Rust once, then one example app for each movement (minSdk 28, for the film)
# Results: slot-557/summary.txt and slot-557/apps/apps.txt; the last line is "slot-557: done". DRY=1 only checks what it needs.
S160=f3daed0c7b3eb79b5666112c467b4225a5e8dac3; S285=4c9d673732f55ebb376b198dd253ec247dca5056; BASE=cac8f36b7d7bff434bb86bd4f9050b718089a4f1; RED_SHEET=495764d247ce55d497218261406894c3abf28476
W=$WORKTREES/bake-native-557
P=$MAIN_WORKTREE
R=$RUN; OUT=$R/slot-557; START_GB=45; STOP_GB=30
BUNDLES=keyboard,keyboard-plain,visual-viewport,close-watcher,ui,modal-dialog,no-touch,no-touch-plain,offset-card,field-width
export CARGO_TARGET_DIR=$SCRATCH/cargo-target CARGO_BUILD_JOBS=6 BAKE_RUST_FAST=1 BAKE_HERMES_ARTIFACTS=$SCRATCH/android-hermes-artifacts-arm64-f14528d9e
export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER="$(cygpath -m "$VCToolsInstallDir")/bin/Hostx64/x64/link.exe" # not the link of Git Bash
[ -z "$(ls $R/slot-557/apps/*.apk 2>/dev/null)" ] || mv $R/slot-557 $R/slot-557-$(date +%H%M%S) # built apps are kept
mkdir -p "$OUT/apps"; : >"$OUT/summary.txt"; : >"$OUT/apps/apps.txt"
free() { df --output=avail -BG /c | tail -1 | tr -dc 0-9; }
say() { echo "$(date +%T) $*" | tee -a "$OUT/summary.txt"; }
step() { # name, wanted result (0 or red), command...
  local name=$1 want=$2 t=$SECONDS code; shift 2
  [ "$(free)" -ge $STOP_GB ] || { say "FAIL $name: less than $STOP_GB GB free, not run"; return 1; }
  "$@" >"$OUT/$name.log" 2>&1; code=$?
  if { [ "$want" = 0 ] && [ $code = 0 ]; } || { [ "$want" = red ] && [ $code != 0 ]; }; then say "ok   $name exit $code $((SECONDS-t))s"
  else say "FAIL $name exit $code $((SECONDS-t))s"; grep -aE "^e: |error(\[|:)|FAILED|failed" "$OUT/$name.log" | head -5 | tee -a "$OUT/summary.txt"; return 1; fi
}
count() { # JUnit reports
  node -e 'const fs=require("fs"),d="native/android/bakenative/build/test-results/testDebugUnitTest";let n=[0,0,0,0],c=0;for(const f of fs.readdirSync(d)){if(!f.endsWith(".xml"))continue;const m=/tests="(\d+)" skipped="(\d+)" failures="(\d+)" errors="(\d+)"/.exec(fs.readFileSync(d+"/"+f,"utf8"));c++;m.slice(1).forEach((x,i)=>n[i]+=+x)}console.log("     "+process.argv[1]+": "+c+" classes, "+n[0]+" tests, "+n[1]+" skipped, "+(n[2]+n[3])+" failed")' "$1" 2>&1 | tail -1 | tee -a "$OUT/summary.txt"
}
GRADLE() { sh native/android/gradlew --project-dir native/android --init-script $RUN/forks.init.gradle --console=plain "$@"; }

# What has to be true before anything is built.
bad=0; need() { local what=$1; shift; "$@" >/dev/null 2>&1 || { say "FAIL before the start: $what"; bad=1; }; }
clean_tree() { [ -z "$(git -C "$1" status --porcelain)" ]; }
need "$START_GB GB free, have $(free)" [ "$(free)" -ge $START_GB ]
need "clean #557 worktree" clean_tree $W; need "clean main worktree" clean_tree $P
need "branch fix/android-28-keyboard at the 160 ms commit" [ "$(git -C $W rev-parse fix/android-28-keyboard)" = $S160 ]
need "#557 worktree on its branch" [ "$(git -C $W branch --show-current)" = fix/android-28-keyboard ]
need "main worktree on its branch" [ "$(git -C $P branch --show-current)" = test/488-min-sdk-28 ]
for m in 160:$S160 285:$S285; do b=test/557-film-${m%%:*}
  need "$b contains ${m#*:}" git -C $P merge-base --is-ancestor ${m#*:} $b
  need "$b contains the test branch" git -C $P merge-base --is-ancestor test/488-on-main $b
done
need "the 285 ms commit is not in the 160 ms app" bash -c "! git -C $P merge-base --is-ancestor 51a766be7 test/557-film-160"
need "same Rust, JS and examples in both apps" git -C $P diff --quiet test/557-film-160 test/557-film-285 -- native/rust native/jsi native/hermes packages examples tests
for f in libhermesvm libbakehermes libc++_shared; do need "Hermes for Android: $f" test -f $BAKE_HERMES_ARTIFACTS/android/arm64-v8a/$f.so; done
need "the red test" test -f $R/red557/BakeImeRedTest.kt
[ $bad = 0 ] || exit 1
say "160 ms $S160, 285 ms $S285, $(free) GB free"
[ -z "${DRY:-}" ] || { say "dry run: ready"; exit 0; }
before=$(tasklist //FI "IMAGENAME eq java.exe" //FO CSV //NH | cut -d'"' -f4 | sort)

tests() {
  cd "$W" || return 1
  local A=native/android/bakenative/src; local TD=$A/test/kotlin/com/bakenative ms sha
  for m in 160:$S160 285:$S285; do ms=${m%%:*}; sha=${m#*:}
    git checkout -q --detach $sha || { say "FAIL checkout $sha"; break; }
    step compile-$ms 0 GRADLE :bakenative:compileDebugKotlin :bakenative:compileReleaseKotlin :bakenative:compileDebugUnitTestKotlin :bakenative:compileDebugAndroidTestKotlin || continue
    say "COMPILED $ms ms: $sha"
    if [ $ms = 160 ]; then # Red once: the code and tests of PR A, and one test that uses nothing new.
      git restore --source=$BASE --worktree -- $A; rm -f $A/main/kotlin/com/bakenative/BakeIme{Below30,Motion,Window}.kt $TD/BakeIme{Below30,Motion,Window}Test.kt
      cp $R/red557/BakeImeRedTest.kt $TD/
      step red red GRADLE :bakenative:testDebugUnitTest --tests '*BakeImeRedTest' -i; count red
      grep -q "^e: " "$OUT/red.log" && say "FAIL red run did not compile"
      grep -aoE "BakeImeRedTest > .*(FAILED|PASSED)" "$OUT/red.log" | sort -u | tee -a "$OUT/summary.txt"
      git restore --source=HEAD --staged --worktree -- $A; rm -f $TD/BakeImeRedTest.kt
      clean_tree . || { say "FAIL not restored after red"; return 1; }
      # Red for the floating sheet: the new tests with the code before that fix. Two of the three have to fail, the third is a control.
      git restore --source=$RED_SHEET --worktree -- $A/main
      step red-sheet red GRADLE :bakenative:testDebugUnitTest --tests '*BakeImeBelow30Test.aFloatingSheet*' --tests '*BakeImeWindowTest.aKeyboardThatWasOpen*' --tests '*BakeImeWindowTest.aFieldInAFloatingSheet*' -i; count red-sheet
      grep -q "^e: " "$OUT/red-sheet.log" && say "FAIL red-sheet run did not compile"
      grep -aoE "BakeIme[A-Za-z0-9]+Test > .*(FAILED|PASSED)" "$OUT/red-sheet.log" | sort -u | tee -a "$OUT/summary.txt"
      git restore --source=HEAD --staged --worktree -- $A; clean_tree . || { say "FAIL not restored after red-sheet"; return 1; }
    fi
    step green-$ms 0 GRADLE :bakenative:testDebugUnitTest --tests '*BakeIme*' --tests '*BakeBackImeTest' --tests '*BakeRootImeLogicTest' --tests '*BakeRootViewportMathTest' --tests '*BakeAndroid9Test' -i; count green-$ms
    grep -aoE "Bake[A-Za-z0-9]+Test > .*FAILED|AssertionError.*" "$OUT/green-$ms.log" | sort -u | head -20 | tee -a "$OUT/summary.txt"
    step all-tests-$ms 0 GRADLE :bakenative:testDebugUnitTest --continue; count all-tests-$ms
  done
  git checkout -q fix/android-28-keyboard
  step public-api 0 bash $R/kapi.sh
  step lint 0 node tools/check-android-api.ts
  # The device tests as one APK (no Rust and no Hermes in it), API 28 and 29, then 34 as the reference.
  step device-tests-apk 0 GRADLE :bakenative:assembleDebugAndroidTest &&
    cp native/android/bakenative/build/outputs/apk/androidTest/debug/*.apk "$OUT/apps/bakenative-557-device-tests-160ms-${S160:0:9}.apk"
}
apps() {
  cd "$P" || return 1
  local ms sha head apk name flags=
  for ms in 160 285; do sha=S$ms; sha=${!sha}
    git checkout -q --detach test/557-film-$ms || { say "FAIL checkout film $ms"; break; }
    head=$(git rev-parse HEAD)
    if [ -z "$flags" ]; then
      step repo-rules 0 node tools/check-repo-rules.ts
      step js 0 pnpm build || break
      # Only what the film, the 11 tests and the other scripts open. The old bundles are from another commit.
      rm -rf examples/android-brownfield/build/react examples/android-brownfield/build/octane
      step bundles 0 node examples/android-brownfield/make.ts --bundles-only --only $BUNDLES || break
      step rust 0 sh native/android/bakenative/build-rust.sh || break
      flags="--skip-bundles --skip-rust --no-run"
    fi
    rm -f examples/android-brownfield/app/build/outputs/apk/release/*.apk
    step app-$ms 0 node examples/android-brownfield/make.ts $flags || continue
    apk=$(ls examples/android-brownfield/app/build/outputs/apk/release/*.apk | head -1); name=brownfield-557-${ms}ms-${sha:0:9}.apk
    cp "$apk" "$OUT/apps/$name"
    echo "$name | movement $ms ms | #557 commit $sha | built from $head | library $(sha256sum native/android/bakenative/build/rustJniLibs/arm64-v8a/libbakenative.so | cut -c1-16)" >>"$OUT/apps/apps.txt"
  done
  git checkout -q test/488-min-sdk-28
}
ANDROID_NDK_ROOT=${ANDROID_NDK_ROOT:-$(cygpath -m "$LOCALAPPDATA")/Android/Sdk/ndk/28.2.13676358}; export ANDROID_NDK_ROOT ANDROID_NDK_HOME=$ANDROID_NDK_ROOT
tests & t=$!; apps & a=$!; wait $t $a
(cd "$OUT/apps" && sha256sum *.apk | tee -a apps.txt >>"$OUT/summary.txt")
[ "$(ls "$OUT/apps"/brownfield-557-*.apk 2>/dev/null | wc -l)" = 2 ] && [ "$(sha256sum "$OUT/apps"/brownfield-557-*.apk | cut -c1-64 | sort -u | wc -l)" = 2 ] || say "FAIL there are not two different apps"
for p in $(tasklist //FI "IMAGENAME eq java.exe" //FO CSV //NH | cut -d'"' -f4 | sort); do
  echo "$before" | grep -qx "$p" && continue
  # Only a Gradle or Kotlin daemon that started during this run and works in one of these two folders or for their builds.
  c=$(powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=$p').CommandLine")
  case "$c" in *GradleDaemon*|*KotlinCompileDaemon*) say "own daemon? $p";; *) say "other java $p";; esac
done
say "trees: $(git -C $W status --porcelain | wc -l) and $(git -C $P status --porcelain | wc -l) changed files, $(free) GB free"
say "slot-557: done"
