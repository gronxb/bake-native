---
'@bake-native/core': patch
---

iOS, Android, macOS and Windows: a view that the page removes gives its text, styles, attributes and layout back at once. Before, they stayed until JavaScript's garbage collection let go of the view, so an app that opened and closed many pages could hold the memory of several of them.
