---
'bake-native': patch
---

The prebuilt macOS host can now load native modules that use local XCFrameworks with a static C archive and a Clang module map. The plugin rebuilds when the selected archive or its headers change.
