---
'bake-native': minor
'@bake-native/core': minor
---

A native build now fails with `first-screen-read` when the first screen reads the window size or pixel ratio (`Dimensions.get`, `useWindowDimensions`, `PixelRatio`). The bake draws in a made-up 800 × 600 · 2x window, so the baked first screen used to show that size until the real one arrived. Lay the first screen out with flex, or read the size in an effect after the first commit. `StyleSheet.hairlineWidth` is not a read.
