---
"@bake-native/core": patch
---

What changes in a hidden box now shows when the box comes back. When something in a box with `display: none` had changed, later changes in it could be missed: text kept the look of its old state under rules such as `.open .title` or Tailwind's `group-*`, and a `TextInput` or `Switch` that was itself hidden came back with its old value.
