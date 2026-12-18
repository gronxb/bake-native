---
"@bake-native/core": patch
---

Populate accessible text value on text-only `status`, `alert`, `log`, `paragraph`, and `note` containers when text lives in child text nodes, fixing desktop accessibility live-region text exposure on macOS and Windows.
