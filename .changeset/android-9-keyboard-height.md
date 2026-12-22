---
'@bake-native/core': patch
---

Android 10 and older: report the keyboard's height and whether it is open in a window with any `windowSoftInputMode`, with one movement for each change. The system gives only the final height there, so BakeNative moves to it in 285 ms, with the time and curve of Android 11. With animations turned off it reports only the end. Your mode is not changed. With `adjustNothing`, which tells a window nothing about the keyboard there, BakeNative adds an empty window of one pixel width that takes neither focus nor touches, only while one of its text fields has the focus.

**Behavior change on Android 10 and older:** the keyboard is no longer part of the safe area, as on every newer version. An edge-to-edge page in a window with `adjustResize` used to move up by itself. Use `KeyboardAvoidingView`, `KeyboardAwareScrollView` or the keyboard API there. A window that is not edge-to-edge still shrinks.
