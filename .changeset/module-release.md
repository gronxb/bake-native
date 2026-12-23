---
'@bake-native/core': minor
---

Upgrade your copies of two modules: run `bake module upgrade audio` and `bake module upgrade screen-utils`. Without the upgrade, the microphone can keep recording and the screen can stay awake after the user has closed a BakeNative screen.

Closing a screen on iOS and Android now stops a recording that is still running, deletes its unfinished file, and lets the screen sleep again. This works even if the app's JavaScript has failed or never cleaned up. `ScreenUtils.setKeepAwake(false)` no longer turns off a keep-awake flag that the host app set itself.

A native module can override `releaseResources()` to let go of what it holds when its screen closes. Modules without it work as before.
