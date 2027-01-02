---
'@bake-native/core': patch
---

On native platforms, a box with `aspect-ratio`, a width and a `min-height` or `max-height` now keeps its width, as in Chromium. The same holds for a height with a `min-width` or `max-width`. Before, a full-width chart with `aspect-video min-h-[300px]` was wider than a narrow card around it.
