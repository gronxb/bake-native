---
'@bake-native/core': minor
---

**Breaking change.** On iOS, Android, macOS and Windows, `overflow` cuts and scrolls only the boxes that the element contains, as in a browser. Before, it also cut absolutely positioned children that are laid out by a box further out.

An absolutely positioned child of a `ScrollView` without `position: relative` no longer scrolls with it and is no longer cut by it. The same child of a box with `overflow: hidden` shows outside that box. The page of a `KeyboardAwareScrollView` no longer moves for a focused `TextInput` placed like that, since scrolling cannot bring it above the keyboard. On the web the page still scrolls for it. **What to do:** set `position: relative` on the parent that should hold the child:

```tsx
<ScrollView style={{ position: 'relative' }}>
  <View style={{ position: 'absolute', top: 0, right: 0 }} />
</ScrollView>
```

Some boxes still hold such a child on these targets, also when they stand between the scroller and the child: a box with `opacity` below 1, a `Pressable`, a native view of your app, and the other cases in the support list.

On iOS, while a `<Modal>` is open, `Keyboard` and the keyboard hooks report the part of the window that the keyboard covers, as on Android. Before, they reported the part of the BakeNative view, which is less when that view ends above the bottom of the window.
