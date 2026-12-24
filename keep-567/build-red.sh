#!/bin/sh
# One APK with both red proofs of #567. Run in a clean checkout of 39cd15bba that has a finished
# normal Brownfield build (all bundles and libbakenative.so for arm64-v8a).
# The keyboard bundles (React, Octane) get a Done button that does nothing. The visual-viewport bundle
# gets a keyboard whose closing is never reported.
set -eu
E=~/bn-evidence/issue-567
trap 'git checkout -- packages/core packages/react packages/octane' EXIT
git diff --quiet HEAD
git apply "$E/red-2-done-does-nothing.patch"
node examples/android-brownfield/make.ts --e2e --only keyboard --bundles-only
git apply -R "$E/red-2-done-does-nothing.patch"
git apply "$E/red-1-closing-not-reported.patch"
node examples/android-brownfield/make.ts --e2e --only visual-viewport --skip-rust --no-run
