#!/bin/bash
# Never merged. Compiles the driver and walks through the packaged app. Lines only: no picture, no address, no code.
[ "$RUNNER_ENVIRONMENT" = github-hosted ] || { echo "only on a hosted runner"; exit 9; }
set -euo pipefail
if [ "$(uname)" = Darwin ]; then
  W=$RUNNER_TEMP/port R=$HOME/evidence/port; mkdir -p "$R" "$W"
  xcrun swiftc .github/port-drive.swift -o "$W/drive"
  [ "${1:-}" = driver ] && { echo '{"do":"allowed"}' | "$W/drive" 1; exit; }
  # Outside the runner's temporary folder, as an app of a person is; an Apple processor runs only signed code.
  ditto "$(find "$W/out" -name '*.app' -prune -print | head -1)" "$R/App.app"
  codesign --verify --deep "$R/App.app" 2>/dev/null || codesign --force --deep --sign - "$R/App.app"
  PROGRAM=$R/App.app/Contents/MacOS/$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$R/App.app/Contents/Info.plist")
  echo "SHA-256 $(shasum -a 256 "$PROGRAM" | cut -d' ' -f1)"
else
  W=$(cygpath -m "$RUNNER_TEMP")/port R=$W/run; mkdir -p "$R"
  N='C:\Windows\Microsoft.NET\Framework64\v4.0.30319'
  # csc takes only paths with backslashes: it lost the folder of ".github/port-drive.cs".
  MSYS_NO_PATHCONV=1 "$N\\csc.exe" /nologo "/out:$(cygpath -w "$W")\\drive.exe" "/r:$N\\WPF\\UIAutomationClient.dll" "/r:$N\\WPF\\UIAutomationTypes.dll" "/r:$N\\WPF\\WindowsBase.dll" /r:System.Web.Extensions.dll /r:System.Drawing.dll "$(cygpath -w "$PWD/.github/port-drive.cs")"
  [ "${1:-}" = driver ] && { echo '{"do":"allowed"}' | "$W/drive.exe" 0; exit; }
  powershell -NoProfile -Command 'Set-DisplayResolution -Width 1920 -Height 1080 -Force; Add-Type -AssemblyName System.Windows.Forms; "screen $([Windows.Forms.Screen]::PrimaryScreen.Bounds.Size)"' || true
  PROGRAM=$(find "$W/out" -name Mobile.exe | head -1)
  echo "SHA-256 $(sha256sum "$PROGRAM" | cut -d' ' -f1)"
fi
[ -f "$PROGRAM" ] || { echo "no program"; exit 1; }
D=$W/drive; [ -f "$D.exe" ] && D=$D.exe
node .github/port-walk.mjs "$PROGRAM" "$D" examples/t3-client/test-server/server.ts "$R"
