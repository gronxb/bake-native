#!/bin/bash
# After the window: ~/.bake-slots/slot heavy,ios -- bash run.sh [ios version]
# Per pane: a fling, then a tap on the button (x=60) and, after a second fling, on our own view (x=200).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); os=${1:-26.5}; session="p711-ios-$$"
work=${PROBE_WORK:?a scratch folder}; app=$work/Probe711.app; mkdir -p "$app"
xcrun -sdk iphonesimulator swiftc -parse-as-library -swift-version 5 -target arm64-apple-ios17.0-simulator \
  "$here/Probe.swift" -o "$app/Probe711"
cat > "$app/Info.plist" <<'P'
<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>dev.probe.p711</string><key>CFBundleExecutable</key><string>Probe711</string>
<key>CFBundleName</key><string>Probe711</string><key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string><key>CFBundleShortVersionString</key><string>1</string>
<key>LSRequiresIPhoneOS</key><true/><key>UILaunchScreen</key><dict/>
<key>MinimumOSVersion</key><string>17.0</string></dict></plist>
P
codesign -s - -f "$app"
ad() { agent-device "$@" --session "$session"; }
trap 'ad close || true; ad disconnect || true' EXIT
agent-device connect --remote-config ~/.simlock/agent-device-farm.json --session "$session"
ad open --platform ios --os "$os"
ad install "$app"
ad open dev.probe.p711
# Pane centers on a 402 x 874 pt screen (top inset 62): check them on the first screenshot.
for y in 300 530 760; do for x in 60 200; do
  ad swipe "$x" $((y + 60)) "$x" $((y - 60)) --no-post-gesture-stabilization
  ad press "$x" "$y"
  ad get text 'id=log' | tee -a "$work/log-$os.txt"
  ad press "$x" "$y"     # at rest: must press
  ad get text 'id=log' | tee -a "$work/log-$os.txt"
done; done
ad screenshot "$work/end-$os.png"
echo "Valid only if a line shows dec=true, or willBeginDragging without a didEndDecelerating before the tap."
