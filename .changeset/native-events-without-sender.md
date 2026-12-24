---
'@bake-native/core': minor
---

**Breaking change.** A native build now stops at `onContextMenu`, `onGotPointerCapture`, `onLostPointerCapture`, `onAnimationStart`, `onAnimationIteration`, `onTransitionRun`, `onTransitionStart`, `onTransitionCancel`, `onToggle` and `onCancel`. No native host ever sent these events, so the handlers never ran. Web builds accept them as before.

What to do:

- `onContextMenu`: use `onLongPress` on a `Pressable` for touch. For the right mouse button on Windows and macOS, use `onPointerDown` and check `event.button === 2`.
- `onGotPointerCapture`: do the work right after your `setPointerCapture()` call. `setPointerCapture()` itself works.
- `onLostPointerCapture`: use `onPointerUp` and `onPointerCancel`.
- `onAnimationStart` and `onAnimationIteration`: use `onAnimationEnd`.
- `onTransitionRun`, `onTransitionStart` and `onTransitionCancel`: use `onTransitionEnd`.
- `onToggle`: use `onPress` on the control that opens and closes the element.
- `onCancel`: use `onRequestClose` on `Modal`.

To keep a handler for the web only, pass it when `import.meta.env.BAKE_TARGET === 'web'`.

`addEventListener` on an element gives the same answer for these event names, and the build now also reports the `mouse*` names and `animationcancel`, which already failed at run time.
