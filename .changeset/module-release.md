---
'@bake-native/core': minor
---

Upgrade your copies of two modules: run `bake module upgrade audio` and `bake module upgrade screen-utils`. Without the upgrade, the microphone can keep recording and the screen can stay awake after a BakeNative root view has closed.

Closing a root view on iOS and Android, or a development reload, now stops a recording that is still running, deletes its unfinished file, and lets the screen sleep again. This works even if the app's JavaScript has failed or never cleaned up. `ScreenUtils.setKeepAwake(false)` leaves alone a keep-awake flag that the host app had already set. On iOS, a flag that the host app sets while the root view holds its own still goes off.

A native module can override `releaseResources()` to let go of what it holds when its root view closes or reloads. Modules without it work as before.
