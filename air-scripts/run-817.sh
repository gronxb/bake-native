#!/bin/sh
# #817. Run in the root of a clean checkout of the commit in README.md: run-817.sh ios|macos
set -u; : "${OUT:?folder for logs and pictures}"; mkdir -p "$OUT"
want=8d92d92df0a7424336dc360b7262eea6e343ab74; [ "$(git rev-parse HEAD)" = $want ] || { echo "wrong commit"; exit 1; }
target="$1"
if [ "$target" = ios ]; then
  : "${UDID:?simulator id}"; export E2E_IOS_DEVICE="$UDID"
  { pnpm install --frozen-lockfile && pnpm build && BAKE_RUST_SLICES="ios-sim macos" sh tools/build-rust-apple.sh; } > "$OUT/build.log" 2>&1 || { tail -20 "$OUT/build.log"; exit 1; }
fi
node tests/e2e/prepare.ts "$target" --only react/ui,octane/ui > "$OUT/prepare-$target.log" 2>&1 || { tail -25 "$OUT/prepare-$target.log"; exit 1; }
pnpm "e2e:$target" scenarios/catalog/universal-ui.e2e.ts --grep "hidden Host" --reporter list --retries 0 --trace on --output ".e2e/p817/$target" 2>&1 | tee "$OUT/$target.log"
# The last step of the test leaves the hidden state on the screen.
[ "$target" = ios ] && xcrun simctl io "$UDID" screenshot "$OUT/ios-after-run.png"
cp -R "tests/e2e/.e2e/p817/$target" "$OUT/report-$target"; find "$OUT/report-$target" -name '*.png'
