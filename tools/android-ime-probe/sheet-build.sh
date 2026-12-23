#!/usr/bin/env bash
# sheet-build.sh   once, from the repository root, with ANDROID_HOME. For sheet.sh: the plain Android probe, and the device tests of the
# library twice, with the code before the fix (red) and with this commit's (green). No Rust, no Hermes, no bundle.
set -eu
RED=495764d247ce55d497218261406894c3abf28476; M=native/android/bakenative/src/main; O=build/ime-sheet
[ -z "$(git status --porcelain -- $M)" ] || { echo "FAIL: $M has changes"; exit 1; }
git merge-base --is-ancestor $RED HEAD
mkdir -p $O; rm -f $O/red.apk $O/green.apk; bash tools/android-ime-probe/build.sh
trap 'git restore --source=HEAD --staged --worktree -- $M' EXIT
apk() {
  sh native/android/gradlew --project-dir native/android --console=plain -q :bakenative:assembleDebugAndroidTest
  cp native/android/bakenative/build/outputs/apk/androidTest/debug/*.apk "$O/$1.apk"
}
git restore --source=$RED --worktree -- $M; apk red
git restore --source=HEAD --staged --worktree -- $M; apk green
echo "built $O/red.apk and $O/green.apk at $(git rev-parse HEAD)"
