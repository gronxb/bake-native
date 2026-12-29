---
"@bake-native/core": patch
---

On iOS, Android, macOS and Windows, `::before` and `::after` with `display: flex` or `inline-flex` default to a row. In a left-to-right row, `justify-content: flex-end` now puts the generated text on the right. Set `flex-direction: column` to place it at the bottom.
