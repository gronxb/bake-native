---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"bake-native": minor
---

**Breaking change.** On the web, a `Modal` now covers the window from every place in the tree, as on iOS, Android, macOS and Windows. Before, a parent with `transform` or `overflow: hidden` moved it or cut it off, and `opacity` or `filter` on a parent changed how it looked.

The `Modal`, and each `Modal` or `Overlay` above it, is now in the browser's top layer (`popover="manual"`). Focus, Escape, `onRequestClose` and `level` work as before.

What can change on your page:

- An element of your own with a high `z-index` is now below an open `Modal`. To show something above it, such as a toast, use an `Overlay`.
- An `Overlay` with no `Modal` below it does not change.

The development error overlay is now in the top layer too, so an open `Modal` does not hide it.
