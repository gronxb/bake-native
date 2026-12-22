---
"@bake-native/core": minor
"@bake-native/compiler": minor
"bake-native": minor
---

Align native `border-style` defaults with W3C CSS Backgrounds & Borders Level 3 (`border-style: none` -> used `border-width: 0`, zero layout space and no painted border when `border-style` is undeclared).

- **Engine (`bake-core`)**: Undeclared `border-style` (and per-side `border-*-style`) now defaults to `none` instead of `solid`, zeroing used border widths in layout and paint across both the zero-CSS and CSS stylesheet merge paths.
- **React Native compatibility (`RN_VIEW_COMPAT_DEFAULTS`)**: Adds `borderWidth: 0`, `borderStyle: 'solid'`, and `borderColor: '#000000'` so apps using `reactNativeCompat: true` with `'react-native'` imports continue to render solid borders from `borderWidth` alone on both Web and Native.
- **Compiler / CLI build warning**: Emits a `border-width-without-style` build warning when CSS rules or inline/StyleSheet styles declare non-zero `border-width` / `borderWidth` without `border-style` outside `reactNativeCompat` mode (silent when `border-style` or a universal `* { border-style: solid }` Preflight reset is present).
