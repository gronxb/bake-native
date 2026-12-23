#!/usr/bin/env bash
# The JVM test of bake-host-android (#516) on PR A and on its base, same slot, same Hermes files. About 8 min, nearly all of it the first compile.
# Results: slot-jvm/summary.txt; the last line is "slot-jvm: done". DRY=1 only checks what it needs.
HEAD_A=ecc1099fdecd1224f5238c671ddacaff52f1592f; BASE=4ba00255211557bab0d511e2afaf45f037cc0e87
R=$RUN; W=$WORKTREES/bake-native-488; OUT=$R/slot-jvm; START_GB=${START_GB:-45}; STOP_GB=30
export CARGO_BUILD_JOBS=6 BAKE_HERMES_ARTIFACTS='$HERMES'
export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER="$(cygpath -m "$VCToolsInstallDir")/bin/Hostx64/x64/link.exe" # not the link of Git Bash
export PATH="$HERMES/windows/x64:$JAVA_HOME/bin/server:$PATH"
mkdir -p "$OUT"; : >"$OUT/summary.txt"; cd "$W" || exit 1
free() { df --output=avail -BG /c | tail -1 | tr -dc 0-9; }; say() { echo "$(date +%T) $*" | tee -a "$OUT/summary.txt"; }
[ -z "$(git status --porcelain)" ] || { say "FAIL not clean"; exit 1; }
[ "$(git rev-parse HEAD)" = $HEAD_A ] || { say "FAIL not on PR A"; exit 1; }
[ -f "$(cygpath -u "$CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER")" ] && [ -f $HERMES/windows/x64/hermesvm.dll ] && [ -f "$JAVA_HOME/bin/server/jvm.dll" ] || { say "FAIL linker, Hermes or JVM is missing"; exit 1; }
[ "$(free)" -ge $START_GB ] || { say "FAIL needs $START_GB GB free, have $(free)"; exit 1; }
[ -z "${DRY:-}" ] || { say "dry run: ready"; exit 0; }
run() { # <name> <commit>
  [ "$(free)" -ge $STOP_GB ] || { say "FAIL $1: less than $STOP_GB GB free, not run"; return; }
  git checkout -q --detach "$2" || { say "FAIL checkout $1"; return; }
  local m=(cargo test --manifest-path native/rust/Cargo.toml -p bake-host-android --features hermes --profile unit-perf --lib) code
  "${m[@]}" -- host_jni::jvm_test --nocapture >"$OUT/$1-jvm.log" 2>&1; code=$?
  say "$1 $(git rev-parse HEAD) JVM test: exit $code; $(grep -aoE '^running .*|LLVM ERROR.*|^test result.*|exit code: [0-9a-fx]*' "$OUT/$1-jvm.log" | tr '\n' ';')"
  "${m[@]}" -- --skip host_jni::jvm_test >"$OUT/$1-rest.log" 2>&1; code=$?
  say "$1 the others: exit $code; $(grep -a '^test result' "$OUT/$1-rest.log")"
}
run pr-a $HEAD_A; run base $BASE
git checkout -q fix/android-28-text-and-touch
say "tree: $(git status --porcelain | wc -l) changed files, $(free) GB free"; say "slot-jvm: done"
