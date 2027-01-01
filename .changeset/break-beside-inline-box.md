---
'@bake-native/core': patch
---

On native platforms, a line can now break directly beside an inline block or an inline image, as in Chromium. A word that touches one no longer runs out of a narrow box. Inside `white-space: nowrap` the line stays whole.
