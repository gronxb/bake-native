---
"@bake-native/core": patch
---

On iOS, a scrolled multiline `TextInput` no longer draws a line of its text over its border and over what is above it. Its `outline` and every `box-shadow` are now drawn, outside the box.
