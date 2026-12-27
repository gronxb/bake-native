---
"@bake-native/core": minor
---

On iOS, Android, macOS and Windows, a page now paints the background, gradient, border, rounded corners, shadow and outline that a stylesheet gives `html`, `body` and `#root`. Until now only the background color of `html` or `body` was painted, on the window. A box with a negative `z-index` lies where Chromium puts it.
