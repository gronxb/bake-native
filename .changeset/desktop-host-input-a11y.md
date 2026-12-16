---
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
---

The desktop host respects more of what the web and the mobile hosts do. A text field fires `change` on Return, a drag keeps receiving pointer events after the pointer leaves the element it started on (pointer capture), the secondary mouse button reaches apps as `pointerdown`/`pointerup` with `button: 2`, and a slider's value can be read and set through the accessibility API. The host also accepts `--args-file <path>` (further arguments as a JSON array of strings), ignores Cocoa `-Name value` arguments instead of taking one as the bundle, and `--fresh-state` starts without the saved screen group.
