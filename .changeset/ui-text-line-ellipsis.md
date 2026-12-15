---
'@bake-native/core': patch
---

Universal UI `Text` with `numberOfLines` ends in an ellipsis at its container's edge on web, Android and Windows. A one-line `Text` in a `Column` used to grow past the `Column` and the screen, so the text was cut off with no ellipsis.
