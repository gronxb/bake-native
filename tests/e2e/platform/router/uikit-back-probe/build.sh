#!/bin/bash
# PROBE, not for main. Builds BackProbe.app for the simulator into build/ beside this file.
set -euo pipefail
cd "$(dirname "$0")"
app=build/BackProbe.app
rm -rf build
mkdir -p "$app"
xcrun --sdk iphonesimulator swiftc -parse-as-library -swift-version 5 -O \
  -target arm64-apple-ios18.0-simulator App.swift -o "$app/BackProbe"
cat > "$app/Info.plist" <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>dev.probe.back</string>
  <key>CFBundleExecutable</key><string>BackProbe</string>
  <key>CFBundleName</key><string>BackProbe</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>MinimumOSVersion</key><string>18.0</string>
  <key>UIDeviceFamily</key><array><integer>1</integer></array>
  <key>UILaunchScreen</key><dict/>
  <key>UIApplicationSceneManifest</key><dict>
    <key>UIApplicationSupportsMultipleScenes</key><false/>
  </dict>
</dict></plist>
P
codesign --force --sign - "$app"
