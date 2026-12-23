#!/usr/bin/env bash
# film-apps.sh   once, from the repository root, after pnpm install and pnpm build. macOS, or Git Bash on Windows. arm64-v8a.
# The two apps for film.sh, in build/ime-film-apps: 160.apk (the product's movement below Android 11) and 285.apk (only to compare).
# They differ in one source file and have the same application ID, so install one at a time. 160.apk is also the app for the other #557 scripts.
# Needs: git fetch origin test/557-film-285. SOURCES=1 only swaps the file there and back. Stops below 25 GB free (STOP_GB).
set -eu
S160=de03c4a88249b8010329ff5117aa2ee905ab694f; F285=da8ec292d62288bc583f0e4cafd9f124f3401d5b # the product commit, and the film branch with the other movement
M=native/android/bakenative/src/main/kotlin/com/bakenative/BakeImeMotion.kt; O=build/ime-film-apps; OUT=examples/android-brownfield/app/build/outputs/apk/release
fail() { echo "FAIL: $1"; exit 1; }
room() { local gb; gb=$(($(df -Pk . | awk 'NR == 2 { print $4 }') / 1048576)); [ "$gb" -ge "${STOP_GB:-25}" ] || fail "$gb GB free, needs ${STOP_GB:-25}"; }
sha() { if command -v shasum >/dev/null; then shasum -a 256 "$@"; else sha256sum "$@"; fi; }
app() { local file=$1; shift; room; rm -f $OUT/*.apk; node examples/android-brownfield/make.ts --skip-bundles --no-run "$@"; cp "$(ls $OUT/*.apk | head -1)" "$O/$file"; }
back() { git restore --source=HEAD --staged --worktree -- $M; }
[ -z "$(git status --porcelain)" ] || fail "the worktree has changes"
git merge-base --is-ancestor $S160 HEAD || fail "this commit does not contain $S160"
git cat-file -e $F285^{commit} 2>/dev/null || fail "git fetch origin test/557-film-285"
[ "$(git diff --name-only $F285 HEAD -- native ':!native/android/bakenative/src/test' ':!native/android/bakenative/src/androidTest')" = $M ] || fail "the movements differ in more than $M"
# Both have the lines in the log that film.sh reads, and nothing else is different from the product.
! git diff $S160 HEAD -- native/android/bakenative/src/main native/rust native/jsi native/hermes | grep "^-" | grep -qv "^---" || fail "the library is more than $S160 plus log lines"
mkdir -p $O; trap back EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
if [ -z "${SOURCES:-}" ]; then
  room; node examples/android-brownfield/make.ts --bundles-only --only keyboard,keyboard-plain,visual-viewport,close-watcher,ui,modal-dialog,no-touch,no-touch-plain,offset-card,field-width
fi
git restore --source=$F285 --staged --worktree -- $M
git diff --quiet $F285 -- $M || fail "the source is not that of $F285"
[ -n "${SOURCES:-}" ] || app 285.apk
back; trap - EXIT
[ -z "$(git status --porcelain)" ] || fail "the source did not come back"
[ -z "${SOURCES:-}" ] || { echo "sources: ok"; exit 0; }
app 160.apk --skip-rust # last, so that the APK left in the tree is the product's
[ "$(sha $O/160.apk $O/285.apk | cut -c1-64 | sort -u | wc -l | tr -d ' ')" = 2 ] || fail "the two apps are the same"
echo "built at $(git rev-parse HEAD)"; sha $O/*.apk
