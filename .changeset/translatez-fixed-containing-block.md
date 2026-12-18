---
"@bake-native/core": patch
---

Ensure CSS transforms such as `translateZ(0)`, `scaleZ(...)`, `translate3d(...)`, and `scale3d(...)` establish a containing block for `position: fixed` descendants across CSS stylesheets and inline styles.
