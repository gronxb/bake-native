#!/usr/bin/env bash
# pr-a-apps.sh   once, from the repository root, after pnpm install and pnpm build. macOS, or Git Bash on Windows. arm64-v8a.
# The apps for the device points of the Android 9 change, in build/pr-a, each with its own application ID, so they can be installed together:
#   base.apk    <id>.base    main before the change; for scroll.sh, rotate.sh and field-width.sh (API 30 and later)
#   head.apk    <id>.head    this commit, for the same scripts
#   debug.apk   <id>.debug   this commit, debuggable: on API 28 its log names each hidden method that ran (field-width.sh)
#   api28.apk   <id>         this commit, for everything else, and left where pnpm e2e:android looks for it
# All four have the same bundles. The library is everything in native/. Its base also gets minSdk 28, because the app asks for it.
# MOVED=1 builds only the apps of moved.sh instead, in build/pr-a/moved: base.apk, control.apk (base again) and head.apk (API 29 and later).
# SOURCES=1 only swaps the sources there and back, and checks them. Stops below 25 GB free (STOP_GB).
set -eu
BASE=4ba00255211557bab0d511e2afaf45f037cc0e87; HEAD_A=ecc1099fdecd1224f5238c671ddacaff52f1592f
SB=77c7294647d5e277f5371a21dc3560a842715afe; SH=7890541fbc9b0969be453e1ee53ba01e83c8ae17 # main and PR A, each with the bench of moved.sh
O=build/pr-a; G=native/android/bakenative/build.gradle.kts; OUT=examples/android-brownfield/app/build/outputs/apk/release
SWAP="native examples/android-brownfield examples/brownfield-catalog.json tests/scroll tests/field-width"
fail() { echo "FAIL: $1"; exit 1; }
room() { local gb; gb=$(($(df -Pk . | awk 'NR == 2 { print $4 }') / 1048576)); [ "$gb" -ge "${STOP_GB:-25}" ] || fail "$gb GB free, needs ${STOP_GB:-25}"; }
sha() { if command -v shasum >/dev/null; then shasum -a 256 "$@"; else sha256sum "$@"; fi; }
make() { room; node examples/android-brownfield/make.ts "$@"; }
app() { # <file> <suffix of the application ID, or nothing> [more flags for make.ts]
  local file=$1 id=$2; shift 2; rm -f $OUT/*.apk
  BAKE_BENCH_ID=$id make --skip-bundles --no-run "$@"
  cp "$(ls $OUT/*.apk | head -1)" "$file"
}
back() { git restore --source=HEAD --staged --worktree -- $SWAP; }
[ -z "$(git status --porcelain)" ] || fail "the worktree has changes"
git merge-base --is-ancestor $HEAD_A HEAD || fail "this commit does not contain $HEAD_A"
[ "$(git diff --name-only $HEAD_A HEAD -- native packages)" = $G ] || fail "native/ or packages/ differs from $HEAD_A in more than minSdk"
[ -z "$(git diff --name-only $BASE $HEAD_A -- packages registry)" ] || fail "packages/ or registry/ changed, so the bundles are not the same"
mkdir -p $O; trap back EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
if [ -n "${MOVED:-}" ]; then
  for c in $SB $SH; do git cat-file -e $c^{commit} || fail "git fetch origin test/488-scroll-base test/488-scroll-head"; done
  git diff --quiet $SB $SH -- examples tests/scroll tests/field-width packages registry || fail "the bench is not the same in both"
  [ -z "$(git diff --name-only $BASE $SB -- packages registry)" ] || fail "packages/ or registry/ changed, so the bundles are not the same"
  mkdir -p $O/moved
  # shellcheck disable=SC2086
  for side in base head; do
    c=$SB; [ $side = base ] || c=$SH; git restore --source=$c --staged --worktree -- $SWAP
    [ -z "$(git diff --name-only $c -- $SWAP)" ] || fail "the sources are not those of $c"
    [ -z "${SOURCES:-}" ] || continue
    [ $side = head ] || make --bundles-only --only scroll-bench
    app $O/moved/$side.apk .$side; [ $side = head ] || app $O/moved/control.apk .control --skip-rust
  done
  back; trap - EXIT; [ -z "$(git status --porcelain)" ] || fail "the sources did not come back"
  [ -z "${SOURCES:-}" ] || { echo "sources: ok"; exit 0; }
  echo "$O/moved holds $SB and $SH"; sha $O/moved/*.apk; exit 0
fi
[ -n "${SOURCES:-}" ] || make --e2e --bundles-only
git restore --source=$BASE --staged --worktree -- native
sed -i.bak 's/minSdk = 29/minSdk = 28/' $G; rm $G.bak
[ "$(git diff --name-only $BASE -- native)" = $G ] || fail "the base library is not that of $BASE"
[ "$(git diff $BASE -- $G | grep -c '^[-+] ')" = 2 ] || fail "minSdk was not changed"
[ -n "${SOURCES:-}" ] || app $O/base.apk .base
back; trap - EXIT
[ -z "$(git status --porcelain)" ] || fail "the sources did not come back"
[ -z "${SOURCES:-}" ] || { echo "sources: ok"; exit 0; }
# The base comes first, so that the native library and the APK left in the tree are those of this commit.
app $O/head.apk .head
BAKE_BENCH_DEBUGGABLE=1 app $O/debug.apk .debug --skip-rust
app $O/api28.apk "" --skip-rust
[ "$(sha $O/base.apk $O/head.apk $O/debug.apk $O/api28.apk | cut -c1-64 | sort -u | wc -l | tr -d ' ')" = 4 ] || fail "two apps are the same"
echo "built at $(git rev-parse HEAD), library of the base $BASE"; sha $O/*.apk
