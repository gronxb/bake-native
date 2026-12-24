---
'@bake-native/core': patch
---

On Android, an embedded root keeps clear only of the part of a system bar that covers it, with or without `mount()`. A card that touches no bar no longer gets space for the status and navigation bars.
