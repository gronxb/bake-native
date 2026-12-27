---
'@bake-native/core': patch
---

macOS and Windows: a `List` that starts at its end (`stickyToBottom`) showed its first rows there until the reader scrolled, when the screen was baked. JavaScript now hears which row each slot has when it starts.
