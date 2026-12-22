---
'@bake-native/core': patch
---

Android 10 and older: report the keyboard's height and whether it is open in a window with `adjustResize` or `adjustPan`, once for each change and with the final height.

**Behavior change on Android 10 and older:** the keyboard is no longer part of the safe area, as on every newer version. An edge-to-edge page in a window with `adjustResize` used to move up by itself. Use `KeyboardAvoidingView`, `KeyboardAwareScrollView` or the keyboard API there. A window that is not edge-to-edge still shrinks.
