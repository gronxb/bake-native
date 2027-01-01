---
"@bake-native/core": patch
---

A box that is translucent, transformed, filtered or isolated now stays above its later siblings on native when a plain wrapper is around it, as in Chromium. On Android, a touch continues when its box changes its place in the paint order.
