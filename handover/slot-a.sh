#!/usr/bin/env bash
# PR A in the Windows build slot. Two lanes run side by side: cargo, and Gradle.
# Results: slot-a/summary.txt; the last line is "slot-a: done".
W=$WORKTREES/bake-native-488
OUT=$RUN/slot-a
export CARGO_BUILD_JOBS=6
export BAKE_HERMES_ARTIFACTS='$HERMES'
HOLD=native/android/bakenative/src/main/kotlin/com/bakenative/BakeViewportPublisher.kt
free() { df --output=avail -BG /c | tail -1 | tr -dc 0-9; }
rm -rf "$OUT"; mkdir -p "$OUT"; cd "$W" || exit 1
say() { echo "$(date +%T) $*" | tee -a "$OUT/summary.txt"; }
[ "$(git branch --show-current)" = fix/android-28-text-and-touch ] && [ -z "$(git status --porcelain)" ] || { say "FAIL wrong branch or not clean"; exit 1; }
[ "$(free)" -ge 40 ] || { say "FAIL less than 40 GB free"; exit 1; }
before=$(tasklist //FI "IMAGENAME eq java.exe" //FO CSV //NH | cut -d'"' -f4 | sort)
say "head $(git rev-parse --short HEAD), $(free) GB free, java before: $(echo $before)"
# name, wanted result (0 or red), command...
step() {
  local name=$1 want=$2 t=$SECONDS code; shift 2
  [ "$(free)" -ge 40 ] || { say "FAIL $name: less than 40 GB free, not run"; return 1; }
  "$@" >"$OUT/$name.log" 2>&1; code=$?
  if { [ "$want" = 0 ] && [ $code = 0 ]; } || { [ "$want" = red ] && [ $code != 0 ]; }; then say "ok   $name exit $code $((SECONDS-t))s"
  else say "FAIL $name exit $code $((SECONDS-t))s"; return 1; fi
}
count() { # JUnit reports written since the step began
  node -e 'const fs=require("fs"),d="native/android/bakenative/build/test-results/testDebugUnitTest";let n=[0,0,0,0],c=0;for(const f of fs.readdirSync(d)){if(!f.endsWith(".xml"))continue;const m=/tests="(\d+)" skipped="(\d+)" failures="(\d+)" errors="(\d+)"/.exec(fs.readFileSync(d+"/"+f,"utf8"));c++;m.slice(1).forEach((x,i)=>n[i]+=+x)}console.log("     "+process.argv[1]+": "+c+" classes, "+n[0]+" tests, "+n[1]+" skipped, "+(n[2]+n[3])+" failed")' "$1" 2>&1 | tail -1 | tee -a "$OUT/summary.txt"
}
GRADLE() { sh native/android/gradlew --project-dir native/android --console=plain "$@"; }
rust() {
  local m=(--manifest-path native/rust/Cargo.toml -p bake-host-android --features hermes)
  step rust-test 0 cargo test "${m[@]}" --profile unit-perf --lib
  step rust-clippy 0 cargo clippy "${m[@]}" --profile unit-perf --lib
}
android() {
  step new-tests 0 GRADLE :bakenative:testDebugUnitTest --tests '*BakeAndroid9*' --tests '*BakeTransformMathTest' --tests '*HeaderInsetOrderTest' || { count new-tests; return; }
  count new-tests
  step all-tests 0 GRADLE :bakenative:testDebugUnitTest --continue; count all-tests
  step lint 0 node tools/check-android-api.ts
  # The two-flag fix taken out: exactly the new hold test has to fail.
  sed -i '/releaseHoldBeforeDraw() {/,/^}/{/viewportRequests.layingOut = false/d;/viewportRequests.heldWhileLayingOut = false/d}' "$HOLD"
  git diff "$HOLD" >"$OUT/red.patch"
  step red-hold red GRADLE :bakenative:testDebugUnitTest --tests '*HeaderInsetOrderTest'
  count red-hold
  git checkout -q -- "$HOLD"
  grep -E 'FAILED|error:|^e: ' "$OUT/red-hold.log" | head -5 | sed 's/^/     red: /' | tee -a "$OUT/summary.txt"
}
rust & r=$!
android & a=$!
wait $r $a
for p in $(tasklist //FI "IMAGENAME eq java.exe" //FO CSV //NH | cut -d'"' -f4 | sort); do
  echo "$before" | grep -qx "$p" && continue
  # Only a Gradle or Kotlin daemon that this run started.
  c=$(powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter 'ProcessId=$p').CommandLine")
  case "$c" in *GradleDaemon*|*KotlinCompileDaemon*) taskkill //PID "$p" //F >/dev/null && say "stopped daemon $p";; *) say "left java $p";; esac
done
say "tree: $(git status --porcelain | tr '\n' ' ')$(free) GB free"
say "slot-a: done"
