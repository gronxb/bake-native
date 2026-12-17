---
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
'@bake-native/toolchain-win32-x64': patch
'@bake-native/toolchain-linux-x64': patch
---

On macOS desktop, apply accessibility actions (`AXPress`, `AXScrollDownByPage`, value/selection updates, and focus) synchronously on the main thread and refresh the `NSAccessibility` element tree before returning to assistive technology, eliminating stale-tree and mid-enumeration races. Subclass `BakeA11yElement` from `NSAccessibilityElement` so element handles keep stable identity when root scroll containers appear or disappear during modal and drawer transitions. Across desktop hosts, also sync the accessibility bridge from the background tick loop whenever timers, rAFs, async commands, or CSS animation completions mutate the document while OS window redraws are paused (for example when a window is occluded or backgrounded).
