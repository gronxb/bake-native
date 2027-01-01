---
'bake-native': patch
---

`bake build` leaves `@font-face` rules inside `@supports not (-bake-native: true)` out of native apps: their fonts are no longer in the bundle or its manifest. Web builds keep them.
