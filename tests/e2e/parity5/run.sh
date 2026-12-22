#!/bin/sh
# parity5: deterministic visual comparison of web (Chromium, the reference), iOS
# simulator and macOS. One command:
#   pnpm --filter @bake-native/e2e-tests parity5
# Steps: build the test variants (web, iOS brownfield Debug, macOS host Debug), run the iOS cells
# (pipeline.parity5-ios.config.ts: it checks the simulator is free and stops its XCUITest runner at the end;
# `pnpm parity5:ios` runs that leg alone), run the macOS cells, write the summary
# (.e2e/parity5/summary.md).
#   E2E_IOS_DEVICE=<udid>     simulator to use (required for ios; must already exist and be
#                             booted, and no agent-device session may own it)
#   PARITY5_ONLY=app-starter  only the cells whose name contains one of these (comma separated)
#   PARITY5_TARGETS=ios,mac   which native targets to run (default both; windows: on Windows,
#                             the e2e target windows-parity5 (`pnpm parity5:windows`, which
#                             needs no POSIX shell);
#                             android: E2E_ANDROID_SERIAL=<an emulator you booted>, never
#                             emulator-5554/5556/5558; the e2e cells of pipeline.android-legs.config.ts)
#   PARITY5_SKIP_BUILD=1      reuse the built variants and the installed app
#   PARITY5_IOS_ARGS='-BakeAppleSharedBoxes 1 -BakeAppleSharedSVG 1'  extra launch arguments (iOS)
#   PARITY5_UPDATE_BASELINES=1  re-record the per-device platform UI baselines
#   PARITY5_ARCHIVE_DIR=<dir>   save re-judgeable sweep artifacts (<platform>.json for every cell;
#                               rendered PNGs for every masked or failing cell)
#   PARITY5_PRUNE=1             prune unmasked passing PNGs after writing summary (always keeps
#                               <platform>.json for every cell and PNGs for masked/failing cells)
# iPhone Duo (right-side back button, two displays): E2E_IOS_DEVICE=<its udid> PARITY5_ONLY=navigation
#   (it must be booted and free). The capture picks the display of the app window's size;
#   FLICKER_DISPLAY=<n> names one instead.
# Build output goes to tests/e2e/.out (git-ignored, on the same volume as the worktree).
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
e2e="$(cd "$here/.." && pwd)"
targets="${PARITY5_TARGETS:-ios,mac}"
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*)
    # Git for Windows' bash (the android target on a Windows host): its coreutils link
    # (/usr/bin/link) comes before MSVC's link.exe on PATH, and bake build's host tools
    # (bake-css-lint and its build scripts) link with MSVC: name it explicitly.
    if [ -z "${CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER:-}" ]; then
      msvc_link=$(where.exe link.exe 2>/dev/null | tr -d '\r' | grep -iv 'usr.bin.link' | head -1 || true)
      if [ -n "$msvc_link" ]; then export CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_LINKER="$msvc_link"; fi
    fi
    ;;
esac

cd "$e2e"
if [ -z "${PARITY5_SKIP_BUILD:-}" ]; then
  node parity5/build.ts --targets "web,$targets"
fi
status=0
case "$targets" in *ios*) npx e2e run --config pipeline.parity5-ios.config.ts || status=1 ;; esac
case "$targets" in *mac*) node parity5/mac.ts || status=1 ;; esac
case "$targets" in *windows*) npx e2e run --config pipeline.windows.config.ts --target windows-parity5 || status=1 ;; esac
case "$targets" in *android*) npx e2e run --config pipeline.android-legs.config.ts --grep 'parity5 android' || status=1 ;; esac
node parity5/report.ts
exit $status
