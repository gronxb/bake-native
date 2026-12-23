---
'bake-native': patch
'@bake-native/core': patch
---

An Android card loads its first screen at its own size. `loadBundle` and `loadBundleFromAssets` with 0 x 0 wait for the first layout, and the `createView` of a packaged feature does the same instead of using the display size.

A prefetch made with `initialProps` that change before the app starts is no longer handed to the app.
