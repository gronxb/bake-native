---
'@bake-native/toolchain-darwin-arm64': patch
'@bake-native/toolchain-darwin-x64': patch
---

On macOS desktop, apply accessibility actions (`AXPress`, `AXScrollDownByPage`, value/selection updates, and focus) synchronously on the main thread and refresh the `NSAccessibility` element tree before returning to assistive technology, eliminating stale-tree and mid-enumeration races. Subclass `BakeA11yElement` from `NSAccessibilityElement` so element handles keep stable identity when root scroll containers appear or disappear during modal and drawer transitions.
