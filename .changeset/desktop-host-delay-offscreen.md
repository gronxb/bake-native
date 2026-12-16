---
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-linux-x64': patch
---

The desktop host:
- Supports `Platform.delay`.
- Reports a node that the window shows none of as offscreen to UI Automation, as Chromium does.
- Treats an accessibility press as a full click, so the popover source rule and sheets apply.
- Sends `blur` and `focus` when script moves focus.
- Lets a click that light-dismisses a popover reach the control under it.
- Exposes a native select's options as a menu on macOS, and opens a node's context menu on an accessibility show-menu action.
