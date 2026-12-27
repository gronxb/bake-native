---
"@bake-native/core": patch
---

A text breaks its lines, and gets as narrow as it can, at the same places as in a browser.

- "-12,000" keeps its minus.
- "가-나" breaks after the hyphen, not before it.
- "$64,231.50" with `word-break: break-all` keeps "$6" together.
