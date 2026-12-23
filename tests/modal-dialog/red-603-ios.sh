#!/bin/sh
# RED PROOF for #603, never merge. Copies a built Brownfield simulator app and replaces only the
# bundle of the Modal dialog page, so no xcodebuild is needed.
#   sh tests/modal-dialog/red-603-ios.sh <green iOSBrownfield.app> <new red.app>
# Run it in a checkout of the app's own commit (ReactBundle/build.json) with the red patch applied.
set -eu
green="$1"; red="$2"
repo="$(cd "$(dirname "$0")/../.." && pwd)"
page="$repo/tests/modal-dialog/react"
grep -q 'marginTop: 9' "$page/src/App.tsx" || { echo "error: the red patch is not applied" >&2; exit 1; }
[ -f "$green/ReactBundle/modal-dialog/app.hbc" ] || { echo "error: $green has no modal-dialog page" >&2; exit 1; }
[ ! -e "$red" ] || { echo "error: $red exists already" >&2; exit 1; }
echo "green app: $(cat "$green/ReactBundle/build.json")   checkout: $(git -C "$repo" rev-parse --short=8 HEAD)"
hermesc="${BAKE_HERMESC:-$repo/native/hermes/artifacts/bin/hermesc}"
# The styles build-octane.sh gives this row.
node "$repo/packages/cli/dist/bake.js" build --root "$page" --target ios --hermesc "$hermesc" \
  --style "$repo/packages/core/fonts/geist.css" --style "$repo/examples/ios-brownfield/geist.css"
cp -R "$green" "$red"
new="$red/ReactBundle/modal-dialog"
for old in app.hbc app.css frame.baked manifest.json chunks frames assets fonts; do rm -rf "${new:?}/$old"; done
for f in app.hbc app.css frame.baked manifest.json frames assets fonts; do
  [ ! -e "$page/dist/ios/$f" ] || cp -R "$page/dist/ios/$f" "$new/"
done
mkdir "$new/chunks"
cp "$page/dist/ios/chunks/"*.hbc "$new/chunks/"
codesign --force --sign - --preserve-metadata=identifier,entitlements,flags "$red"
codesign --verify --deep "$red"
echo "red app: $red. Only these files differ:"
diff -rq "$green" "$red" || true
