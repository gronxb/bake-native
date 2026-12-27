---
"@bake-native/core": patch
---

On Android, a text that fades is no longer drawn again for each frame. This matters most for text with a blurred `text-shadow`, which was blurred again each time although only its opacity changed. A text with a `box-shadow`, an `outline` or some gradients is still drawn for each step.
