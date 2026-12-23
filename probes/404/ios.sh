#!/bin/sh
# Builds probes/404/insets.swift alone and runs it on an existing simulator: the one whose
# UDID is $1, so that it never takes one that somebody else uses. It creates and deletes none.
set -eu
if [ $# -ne 1 ]; then
  echo "usage: ios.sh <UDID>, one of:"
  xcrun simctl list devices available | grep iPhone
  exit 2
fi
cd "$(dirname "$0")"
OUT="$(mktemp -d)"
APP="$OUT/Insets404.app"
ID=dev.probe.insets404
SIM=
BOOTED=
cleanup() {
  [ -z "$SIM" ] || xcrun simctl uninstall "$SIM" "$ID" >/dev/null 2>&1 || true
  [ -z "$BOOTED" ] || xcrun simctl shutdown "$SIM" >/dev/null 2>&1 || true
  rm -rf "$OUT"
}
trap cleanup EXIT
mkdir "$APP"
xcrun --sdk iphonesimulator swiftc -parse-as-library -swift-version 5 -O \
  -target "$(uname -m)-apple-ios17.0-simulator" insets.swift -o "$APP/Insets404"
cat > "$APP/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>$ID</string>
<key>CFBundleExecutable</key><string>Insets404</string>
<key>CFBundleName</key><string>Insets404</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>MinimumOSVersion</key><string>17.0</string>
<key>UIDeviceFamily</key><array><integer>1</integer></array>
<key>UILaunchScreen</key><dict/>
<key>UIApplicationSceneManifest</key><dict>
<key>UIApplicationSupportsMultipleScenes</key><false/>
<key>UISceneConfigurations</key><dict><key>UIWindowSceneSessionRoleApplication</key><array><dict>
<key>UISceneConfigurationName</key><string>Default</string>
<key>UISceneDelegateClassName</key><string>SceneDelegate</string>
</dict></array></dict></dict>
</dict></plist>
PLIST
codesign --force --sign - "$APP"
SIM="$1"
if ! xcrun simctl list devices booted | grep -q "$SIM"; then
  BOOTED=1
  xcrun simctl bootstatus "$SIM" -b >/dev/null
fi
echo "simulator $SIM"
xcrun simctl install "$SIM" "$APP"
xcrun simctl launch --console-pty "$SIM" "$ID" | tee "$OUT/log"
grep -q 'PROBE done' "$OUT/log"
