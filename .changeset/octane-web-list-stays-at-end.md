---
"@bake-native/octane": patch
---

On the web, an Octane List with `stickyToBottom` now opens at its last row and stays there when its size changes. It stopped too early when its rows were taller than `estimatedItemHeight`.
