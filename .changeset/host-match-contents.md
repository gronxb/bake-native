---
'@bake-native/core': minor
'@bake-native/react': minor
'@bake-native/octane': minor
'bake-native': minor
---

**Breaking change.** `<Host matchContents>` of Universal UI is as wide as its content on every target, and never wider than its parent. On iOS, Android, macOS and Windows it filled its parent before; on the web, where it was an `inline-block`, it now starts a line of its own. To keep the full width, leave `matchContents` out.

On iOS, a SwiftUI `<Host matchContents>` in a box narrower than its content is now as tall as the wrapped content. Before, it had the height of the unwrapped content.
