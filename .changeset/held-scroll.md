---
"@bake-native/core": patch
---

A `View` that is scrolled and then gets `overflow: hidden` stays where it is on iOS and Android, as in a browser. Before, it was drawn at the start, and a tap reached another child than the one under the finger. On iOS a `View` with `overflow: auto` or `scroll` now also takes `onPress` on its own box.
