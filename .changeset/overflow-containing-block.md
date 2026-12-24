---
'@bake-native/core': minor
---

**Breaking change.** On iOS, Android, macOS and Windows, `overflow` cuts and scrolls only the boxes that the element contains, as in a browser. Before, it also cut absolutely positioned children that are laid out by a box further out.

An absolutely positioned child of a `ScrollView` without `position: relative` no longer scrolls with it and is no longer cut by it. The same child of a box with `overflow: hidden` shows outside that box. **What to do:** set `position: relative` on the parent that should hold the child:

```tsx
<ScrollView style={{ position: 'relative' }}>
  <View style={{ position: 'absolute', top: 0, right: 0 }} />
</ScrollView>
```

A box that also has `opacity` below 1 still cuts such a child on these targets. The support list names the other cases.
