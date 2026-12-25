---
'@bake-native/core': patch
---

`@media` gives the answers of Chromium for what it does not know. `not (prefers-color-scheme: purple)` and `not (foo: bar)` no longer match, and `and` and `or` in one condition without parentheses match nothing. `(aspect-ratio: 1/2)`, `(grid: 0)`, `(max-color: 8)`, `(min-device-aspect-ratio: 1/2)` and lengths with `min()`, `max()` or `clamp()` now work.
