---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

`<ImageBackground>` keeps its picture inside its own box and behind its children, on every target. The box had no `position`, so the picture filled a box further out and covered text and other children without a `position` of their own. On the web the picture also kept its natural size. The box now has `position: relative` and `isolation: isolate` as defaults. A `position` of yours wins, from `style` and from a class.
