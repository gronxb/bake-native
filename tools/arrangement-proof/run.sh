#!/bin/bash
# Not for a merge. Builds five pages of codex-relay and the module test app before (A) and after (B) the change of
# ArrangementView, draws all in Chromium and in the macOS host, and compares A with B. The content is made up. The log
# has the numbers; nothing is uploaded. The first picture of the host has to have more than one colour, or it stops.
set -u; BEFORE=5676b3583118d74a62d767fc23715490b78ae8e1; AFTER=ee87d57b5a014bd4fb0c8d570b7ee0458b699f33; C=$PWD; export PROOF=$RUNNER_TEMP/proof NO_COLOR=1 NX_DAEMON=false BAKE_DESKTOP_PLUGINS=
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "only on a hosted machine"; exit 2; }
S=$PROOF/tools; mkdir -p $S; cp tools/arrangement-proof/*.mjs $S/
step(){ local n=$1 t x; shift; t=$(date +%s); "$@" > $PROOF/$n.log 2>&1; x=$?; echo "$n: exit $x, $(( $(date +%s) - t )) s"; [ $x = 0 ] || { tail -40 $PROOF/$n.log | cut -c1-300; exit 1; }; }
at(){ git checkout -q -f --detach $1 || exit 1; echo "at $(git rev-parse HEAD)"; }
keep(){ mkdir -p $PROOF/$1/$3 && ditto $2/$4 $PROOF/$1/$3/$4 || exit 1; }
pages(){ step $1-pages-$2 node tests/e2e/parity5/build.ts --targets web,mac --variants $3; local v t; for v in ${3//,/ }; do for t in web mac; do keep $1 tests/e2e/.out/parity5/variants/$v/dist $v $t; done; done; }
# The same edit of the test app in both builds. The host has no native modules here, and the app stops at the first import
# without one, so a missing module does nothing. And the app shows its address, which has another port each time.
plain(){ local f m; for f in $(git ls-files 'tests/registry-modules/*.native.ts' | grep -v '/arrangement-view/'); do m=$(basename $f .native.ts); perl -pi -e "s/getEnforcing<$m>\\('$m'\\)/getEnforcing<$m>('$m', { unsupported: 'noop' })/" $f; done
  perl -pi -e 's/^  bundleId: .*/  bundleId: "a fixed address",/' tests/registry-modules/native/app-info/AppInfo.web.ts tests/registry-modules/react/native/app-info/AppInfo.web.ts
  echo "module app edited: $(git diff --numstat -- tests | wc -l | tr -d ' ') files, $(git grep -c "unsupported: 'noop'" -- 'tests/registry-modules/*.native.ts' | wc -l | tr -d ' ') with a module that may be missing"; git grep -n "getEnforcing<[A-Za-z]*>('[A-Za-z]*')" -- 'tests/registry-modules/*.native.ts' && { echo "STOP: a module is still required"; exit 1; }; true; }
apps(){ plain; local a n t; for a in octane:tests/registry-modules react:tests/registry-modules/react; do n=module-app-${a%%:*}; for t in web mac; do step $1-$n-$t node packages/cli/dist/bake.js build --root ${a#*:} --target $t; keep $1 ${a#*:}/dist $n $t; done; ditto $PROOF/$1/codex-relay-pair/mac/fonts $PROOF/$1/$n/mac/fonts || exit 1; done; }
at $BEFORE; step install pnpm install --frozen-lockfile --prefer-offline; step js pnpm check --only js-build; step renderers pnpm --filter @bake-native/octane --filter @bake-native/react build
pages A first codex-relay-pair
cp ${CARGO_TARGET_DIR:-native/rust/target}/release/bakenative-parity5 $PROOF/bakenative-parity5 || exit 1; shasum -a 256 $PROOF/bakenative-parity5 | cut -c1-64
echo "== the first start of the host"; node $S/shots.mjs $C mac codex-relay-pair-light-desktop; ls -l $PROOF/shots/mac/A/codex-relay-pair-light-desktop
node $S/colours.mjs $C $PROOF/shots/mac/A/codex-relay-pair-light-desktop/hydrated.png || { echo "STOP: this machine takes no picture of the window"; exit 1; }
R=codex-relay-chat,codex-relay-settings,codex-relay-preview,codex-relay-editor
pages A rest $R; apps A; at $AFTER; pages B all codex-relay-pair,$R; apps B
cmp $PROOF/bakenative-parity5 ${CARGO_TARGET_DIR:-native/rust/target}/release/bakenative-parity5 && echo "one host program for both"
bad=0; for t in web mac; do echo "== $t"; node $S/shots.mjs $C $t || bad=1; node $S/compare.mjs $C $t || bad=1; done; exit $bad
