---
'@bake-native/core': patch
---

iOS: a pushed screen whose `Header` has no `tintColor` no longer keeps the `tintColor` of the screen before it. Its actions and back button look as they would on a first screen: in the host app's tint, or in the color that fits the page. The host app's own screen also gets its tint back when several screens close at once. If a screen relied on the old behavior, set `tintColor` on it.
