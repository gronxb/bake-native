---
"@bake-native/core": patch
---

Defer re-entrant mobile synthetic `focus`/`blur` events triggered inside `root.eventScope` layout flushes, and align UIKit `accessibilityElements` with back-to-front `zPosition` order when siblings invert paint order.
