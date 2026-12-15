---
'@bake-native/core': patch
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-darwin-arm64': patch
---

Fix the `bake dev` error modal on desktop:

- It now uses the system UI font (Segoe UI on Windows) instead of the platform default. On Windows the default is Times New Roman, so an app that sets no font on its root showed the modal in a serif font.
- It no longer covers the window's title bar. On Windows the title bar stays above the modal, so minimize, maximize and close keep working. A desktop modal now reads the title bar's height as `env(safe-area-inset-top)`, so the error modal's content starts below the title bar on Windows and below the traffic lights on macOS.
