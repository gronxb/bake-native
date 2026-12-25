#!/usr/bin/env bash
# libhermesvm.so (arm64-v8a) of the merge of #1137 with #667 PR 2, in folders of its own that it removes again.
# Run: bash ../../pr2/watch.sh 88f3-hermes 34900 33792 bash hermes.sh   It used 860 MiB and 2 minutes for PR 2.
set -euo pipefail; P=$(cd "$(dirname "$0")" && pwd); W=~/bn-evidence/wt-1137; HEAD=adc2e2573515a22a6215149e263bf4a9e15497b3; B=$P/hermes-build; A=$W/native/hermes/artifacts
[ "$(git -C $W rev-parse HEAD)" = $HEAD ] && [ -z "$(git -C $W status --porcelain)" ] || { echo "wt-1137 is not at $HEAD, or not clean"; exit 2; }
[ ! -L "$W/native/hermes" ] && [ ! -e "$A" ] && [ ! -L "$A" ] && [ ! -e "$B" ] && [ ! -e "$P/lib" ] || { echo "$A, $B or $P/lib exists, or is a link"; exit 2; }
trap 'rm -rf "${B:?}" "${A:?}"' EXIT # Neither was there before.
sha=$(sed -n 's/.*static let pinnedSHA = "\([0-9a-f]*\)".*/\1/p' $W/tools/build-hermes/Plugins/BuildHermes/plugin.swift)
mkdir -p $B; git clone -q --shared -n ~/workspace/bake-native/vendor/hermes $B/source; git -C $B/source checkout -q --detach "$sha"
export PATH="$(mise where node@24.22.1)/bin:$PATH" HERMES_ANDROID_BUILD_DIR=$B HERMES_ANDROID_ABIS=arm64-v8a BAKE_HERMESC=~/workspace/bake-native/native/hermes/artifacts/bin/hermesc CMAKE_BUILD_PARALLEL_LEVEL=4
echo "head $HEAD, hermes $sha"; bash $W/tools/build-hermes/android.sh > $P/hermes.log 2>&1 || { tail -30 $P/hermes.log; exit 1; }
mkdir $P/lib; cp $A/android/arm64-v8a/libhermesvm.so $P/lib/; echo $HEAD > $P/lib/head.txt; du -sm $B; (cd $P/lib && shasum -a 256 libhermesvm.so | tee sha256.txt)
[ "$(cut -d' ' -f1 $P/lib/sha256.txt)" != "$(cut -d' ' -f1 $P/../../pr2/lib/sha256.txt | head -1)" ] || { echo "the same library as PR 2's"; exit 1; }; echo "built 1 of 1"
