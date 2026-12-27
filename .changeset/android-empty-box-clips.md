---
"@bake-native/core": patch
---

On Android, a view with `overflow: hidden` and a height or a width of 0 hides its content, as on the other platforms. Before, a closed panel still showed its text.
