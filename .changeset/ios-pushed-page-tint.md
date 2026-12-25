---
'@bake-native/core': patch
---

iOS: a pushed screen whose `Header` has no `tintColor` no longer puts the `tintColor` of the screen before it on the navigation bar. The bar has the host app's tint there, or white over a dark page when the host lets the page style its bar. The host app's own screen also gets its tint back when several screens close at once. If a screen relied on the old behavior, set `tintColor` on it.
