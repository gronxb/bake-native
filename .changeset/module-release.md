---
'@bake-native/core': minor
---

Closing a BakeNative screen on iOS and Android now stops a microphone recording that is still running, deletes its file, and lets the screen sleep again. This works even if the app's JavaScript has failed or never cleaned up.

Update your copies with `bake module upgrade audio` and `bake module upgrade screen-utils`. `ScreenUtils.setKeepAwake(false)` no longer turns off a keep-awake flag that the host app set itself.

A native module can override `releaseResources()` to let go of what it holds when its screen closes.
