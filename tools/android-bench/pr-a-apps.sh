#!/usr/bin/env bash
# pr-a-apps.sh   once, from the repository root, after pnpm install and pnpm build. Both apps for the device points of the Android 9 change:
#   build/pr-a/head.apk   this commit, for every point, and left where pnpm e2e:android looks for it
#   build/pr-a/base.apk   the same bundles and the same app with the library of main before the change, only for scroll.sh (API 30 and later)
# The library is everything in native/. Its base also gets minSdk 28, because the app asks for it.
# SOURCES=1 only swaps the sources there and back, and checks both.
set -eu
BASE=4ba00255211557bab0d511e2afaf45f037cc0e87; HEAD_A=cac8f36b7d7bff434bb86bd4f9050b718089a4f1; O=build/pr-a; G=native/android/bakenative/build.gradle.kts
APK=examples/android-brownfield/app/build/outputs/apk/release/app-release.apk
fail() { echo "FAIL: $1"; exit 1; }
[ -z "$(git status --porcelain)" ] || fail "the worktree has changes"
git merge-base --is-ancestor $HEAD_A HEAD || fail "this commit does not contain $HEAD_A"
[ "$(git diff --name-only $HEAD_A HEAD -- native packages)" = $G ] || fail "native/ or packages/ differs from $HEAD_A in more than minSdk"
[ -z "$(git diff --name-only $BASE $HEAD_A -- packages)" ] || fail "packages/ changed, so the bundles are not the same"
git cat-file -e $BASE || fail "the base commit is missing"
mkdir -p $O; rm -f $O/base.apk $O/head.apk
if [ -z "${SOURCES:-}" ]; then
  node examples/android-brownfield/make.ts --e2e --bundles-only
fi
trap 'git restore --source=HEAD --staged --worktree -- native' EXIT
git restore --source=$BASE --staged --worktree -- native
sed -i.bak 's/minSdk = 29/minSdk = 28/' $G; rm $G.bak
[ "$(git diff --name-only $BASE -- native)" = $G ] || fail "the base library is not that of $BASE"
[ "$(git diff $BASE -- $G | grep -c '^[-+] ')" = 2 ] || fail "minSdk was not changed"
if [ -z "${SOURCES:-}" ]; then
  rm -f "$APK"; node examples/android-brownfield/make.ts --e2e --skip-bundles --no-run; cp "$APK" $O/base.apk
fi
git restore --source=HEAD --staged --worktree -- native; trap - EXIT
[ -z "$(git status --porcelain)" ] || fail "the sources did not come back"
[ -z "${SOURCES:-}" ] || { echo "sources: ok"; exit 0; }
# Last, so that the native library and the APK left in the tree are those of this commit.
rm -f "$APK"; node examples/android-brownfield/make.ts --e2e --skip-bundles --no-run; cp "$APK" $O/head.apk
cmp -s $O/base.apk $O/head.apk && fail "both apps are the same"
echo "built at $(git rev-parse HEAD)"; shasum -a 256 $O/head.apk $O/base.apk
