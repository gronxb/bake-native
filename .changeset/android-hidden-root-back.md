---
"@bake-native/core": patch
---

Android: a root that the host has hidden no longer takes Back, whether the host hides its Fragment or uses `GONE` or `INVISIBLE` on the root or a view around it. The event goes to the visible root with the last pushed screen, and then to the host. A card that is only scrolled off screen, or covered by another view, still counts as visible, because Android has not hidden it.
