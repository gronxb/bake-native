---
'@bake-native/core': patch
---

A `List` on the web no longer jumps when `stickyToBottom` turns off in the same render that adds a row. The rows above
the new one moved up by its estimated height.
