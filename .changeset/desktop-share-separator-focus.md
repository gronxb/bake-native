---
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
---

The desktop host's built-in `Share.share()` rejects with `E_ARGUMENT` when there is nothing to share (no `text` and no `url`), as the other platforms and the `share` registry module do; before, it resolved `shared`. On Windows, an element that can take keyboard focus by its `tabindex` (a resizable panel's separator, for example) is keyboard-focusable in UI Automation, so a client can focus it and send it keys.
