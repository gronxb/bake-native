#!/usr/bin/env bash
# Frees disk on a hosted macOS runner before `pnpm check`: the image ships several Xcodes,
# simulator runtimes for every platform and Android system images, and the check's Rust, Swift and
# Gradle builds then run out of space (rust-apple: "No space left on device").
#
# Keeps what the check job uses: the selected Xcode ($KEEP_XCODE), the iOS simulator runtime of its
# SDK (the "Apple host tests (iOS Simulator)" step), and the Android SDK's platforms, build tools and NDKs
# (android-host). Removes the rest. A stopgap: the root fix is a runner with enough disk.
#
#   KEEP_XCODE=/Applications/Xcode_27.2.app .github/scripts/free-macos-disk.sh
#   DRY_RUN=1 … only lists what it would remove.
set -uo pipefail

KEEP_XCODE="${KEEP_XCODE:-/Applications/Xcode_27.2.app}"
DRY_RUN="${DRY_RUN:-}"

free() { df -k / | awk 'NR==2 { printf "%.1f GB free\n", $4 / 1048576 }'; }
remove() {
  for path in "$@"; do
    [ -e "$path" ] || continue
    size=$(du -sk "$path" 2>/dev/null | awk '{ printf "%.1f GB", $1 / 1048576 }')
    echo "  remove $path ($size)"
    [ -n "$DRY_RUN" ] || sudo rm -rf "$path"
  done
}

echo "before: $(free)"

echo "Xcodes other than $KEEP_XCODE:"
if [ -d "$KEEP_XCODE" ]; then
  keep_xcode=$(cd "$KEEP_XCODE" && pwd -P)
  for app in /Applications/Xcode*.app; do
    [ "$(cd "$app" 2>/dev/null && pwd -P)" = "$keep_xcode" ] || remove "$app"
  done
else
  echo "  $KEEP_XCODE is missing: every Xcode stays"
fi

# The iOS runtime of the selected Xcode's simulator SDK (the newest iOS one when none matches).
sdk_version=$(xcrun --sdk iphonesimulator --show-sdk-version 2>/dev/null || true)
echo "Simulator runtimes other than iOS ${sdk_version:-(newest)}:"
runtimes=$(xcrun simctl runtime list -j 2>/dev/null || echo '{}')
keep=$(jq -r --arg v "$sdk_version" '[to_entries[] | .value + {id: .key}
  | select(.platformIdentifier | endswith("iphonesimulator"))]
  | sort_by(.version | split(".") | map(tonumber? // 0))
  | (map(select(.version == $v)) | last) // last | .id // empty' <<<"$runtimes")
[ -n "$keep" ] && echo "  keep runtime $(jq -r --arg id "$keep" '.[$id] | "\(.platformIdentifier) \(.version)"' <<<"$runtimes")"
for id in $(jq -r 'keys[]' <<<"$runtimes"); do
  [ "$id" = "$keep" ] && continue
  echo "  delete runtime $(jq -r --arg id "$id" '.[$id] | "\(.platformIdentifier) \(.version)"' <<<"$runtimes")"
  [ -n "$DRY_RUN" ] || xcrun simctl runtime delete "$id" >/dev/null 2>&1 || true
done

sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Library/Android/sdk}}"
echo "Android system images and emulator ($sdk):"
remove "$sdk/system-images" "$sdk/emulator"

echo "Other SDKs and caches the check does not use:"
remove "$HOME/.dotnet" /usr/local/share/dotnet "$HOME/.ghcup" /usr/local/share/powershell \
  /usr/local/lib/node_modules/@aws-cdk "$HOME/Library/Caches/Homebrew" "$HOME/Library/Developer/Xcode/iOS DeviceSupport"

echo "after: $(free)"
exit 0
