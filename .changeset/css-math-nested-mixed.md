---
"@bake-native/core": minor
"@bake-native/compiler": minor
"bake-native": minor
---

Support arbitrarily nested CSS `calc()`, `min()`, `max()`, and `clamp()` math expressions mixed with percentages, lengths, viewport units, and `env(safe-area-inset-*)` across native layout, dynamic `gap` relayout, `@keyframes` `translate` interpolation, and 4-value image positions. Removes the obsolete `css-math-mixed` fail-closed rule while keeping non-linear percentage math fail-closed on linear-only image properties.
