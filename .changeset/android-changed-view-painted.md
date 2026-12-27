---
"@bake-native/core": patch
---

On Android, a view that an update adds, removes, moves or hides is painted at once. Before, a new button could be in place and take taps while the screen still showed the old picture, until something else drew that area again.
