---
'@bake-native/core': patch
---

A `List` at its end on iOS, macOS and Windows no longer jumps when `stickyToBottom` turns off in the same render that adds
a row. It went to its new end first, so the rows on the screen moved up by the new row.
