---
'@bake-native/core': patch
---

On Android and iOS, tapping a child with `position: relative` or `position: absolute` now reaches the parent’s pointer and click handlers even when the parent has no position set. The child can still handle the click itself and stop it from bubbling.
