#!/bin/bash
# bake-jsi with the pinned Hermes on Linux at both commits, bake-abi with Hermes, and the two repository checks at the head.
set -u; cd $W; export RV_HERMES=$RUNNER_TEMP/hermes BAKE_HERMES_ARTIFACTS=$RUNNER_TEMP/hermes LD_LIBRARY_PATH=$RUNNER_TEMP/hermes/lib; mkdir -p $RV_HERMES/lib
for s in head parent; do python3 - $s <<'P'
import sys
f=sys.argv[1]+'/native/rust/crates/bake-jsi/build.rs'; s=open(f).read(); a='    // Apple targets (macOS, iOS, iOS Simulator)\n'; assert s.count(a)==1; open(f,'w').write(s.replace(a,open('p/linux_build.txt').read()+a))
P
done
( cd head; git update-ref refs/remotes/origin/main HEAD^; git stash -q -- native 2>/dev/null; npm i -g pnpm@$(node -p "(require('./package.json').packageManager||'pnpm@10').split('@')[1].split('+')[0]") > /dev/null 2>&1; pnpm install --frozen-lockfile --ignore-scripts > $L/pnpm.log 2>&1; echo "pnpm exit $?"; node tools/check-changeset.ts --base HEAD^ 2>&1 | tail -8; echo "changeset exit ${PIPESTATUS[0]}"; node tools/check-repo-rules.ts 2>&1 | tail -15; echo "repo rules exit ${PIPESTATUS[0]}"; git stash pop -q; git status --short | head ) 
which ninja clang++ cmake > /dev/null || sudo apt-get install -y --no-install-recommends ninja-build clang > /dev/null 2>&1
sha=$(node -p "require('./head/packages/core/compat.json').hermes.commit"); h=$RV_HERMES/src; git init -q $h; git -C $h fetch -q --depth 1 https://github.com/facebook/hermes.git $sha; git -C $h checkout -q --detach FETCH_HEAD
cmake -S $h -B $RV_HERMES/build -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ -DHERMES_UNICODE_LITE=ON -DHERMES_ENABLE_INTL=OFF -DHERMES_ENABLE_NAPI=OFF -DHERMES_ENABLE_DEBUGGER=OFF -DHERMES_ENABLE_TEST_SUITE=OFF -DHERMES_ENABLE_LIBFUZZER=OFF -DHERMES_ENABLE_FUZZILLI=OFF -DHERMES_BUILD_SHARED_JSI=OFF > $L/cmake.log 2>&1 || tail -30 $L/cmake.log
cmake --build $RV_HERMES/build --target hermesvm hermesc > $L/hermes.log 2>&1 || tail -30 $L/hermes.log
cp "$(find $RV_HERMES/build -name libhermesvm.so | head -1)" $RV_HERMES/lib/; export BAKE_HERMESC="$(find $RV_HERMES/build -name hermesc -type f | head -1)"
t() { (cd $W/$1/native/rust; for p in "bake-jsi" "bake-abi --features hermes"; do n=${p%% *}; cargo test -p $p --no-fail-fast > $L/jsi-$1-$n.log 2>&1; grep -E '^test result' $L/jsi-$1-$n.log | awk -v n="$1 $n" '{p+=$4;f+=$6;i+=$8} END {print "ALL "n": "p" passed "f" failed "i" ignored, "NR" files"}'; grep -E '^test .*FAILED|^error' $L/jsi-$1-$n.log | sort -u | head; done); }
t head & t parent & wait; echo JSI-END
