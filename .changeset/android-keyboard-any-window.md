---
'@bake-native/core': patch
---

Android: the keyboard API, `KeyboardStickyView`, `KeyboardToolbar`, `KeyboardAvoidingView` and `KeyboardAwareScrollView` work in every window, also in one that is not edge-to-edge and in a host that uses up the window insets. On Android 11 and newer the page was told nothing where no insets reached it. An example is a window that is not edge-to-edge and has no action bar. The height is now read from the window itself, and BakeNative moves to it in 160 ms, as on Android 10 and older. In a window that is not edge-to-edge but has an action bar, the page still hears only the end of each opening and closing.

When the system moves the window up for the focused field (`adjustPan`), the height that the page is told is what the keyboard still covers after that move. Bars stand on the keyboard and are no longer lifted twice.

**Behavior change:** on Android 11 and newer `Keyboard.isVisible()` is now `true` while the keyboard is open in a window that passes no insets on. Before it stayed `false`. With `adjustResize` the window has already made the page shorter, so `isVisible()` is `true` and the height is 0: use `isVisible()` and not the height to ask whether the keyboard is open.
