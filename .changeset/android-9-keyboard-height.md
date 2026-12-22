---
'@bake-native/core': patch
---

Android 9 and 10: report the keyboard's height and whether it is open in a window with `adjustResize` or `adjustPan`, and no longer count the keyboard as safe area. An app that shows the keyboard gets one event for each change, with the final height.
