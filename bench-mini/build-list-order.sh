#!/bin/zsh
# #1019, IN A NORMAL SLOT, before the measurement: the web apps of both sides. Run in a checkout of this branch.
#   zsh bench-mini/build-list-order.sh <out>
# Needs git, node 22.22.2 or newer, pnpm 10.24 and cargo (the CLI builds its CSS checker once; BAKE_CSS_LINT names a built one instead).
set -e
[[ -n "$1" ]] || { echo "usage: build-list-order.sh <out>"; exit 2; }
here=${0:A:h}; mkdir -p "$1"; out=${1:A}
cd $here/..
[[ -z "$(git status --porcelain)" ]] || { echo "NOT STARTED: the checkout has changes"; exit 1; }
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @bake-native/e2e-tests exec playwright install chromium
node bench-mini/build-apps.ts $out
echo "a trial with few rounds, judges nothing (its verdicts mean nothing):"
node tests/e2e/list-order/time.ts --apps $out/apps --try || true
echo "BUILT: $out"
