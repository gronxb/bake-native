---
'bake-native': patch
---

An app that uses `useColorScheme()`, `Appearance` or `StatusBar` now builds for a target that one of its native modules does not support, when the app calls that module optionally or the module declares `unsupported: 'noop'`. The build counted a call behind `if (!hasNative(module + '.' + method)) return` as a use of every module in the app. A call without such a check still stops the build.
