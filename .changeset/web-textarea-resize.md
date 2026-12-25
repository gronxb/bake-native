---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

On the web, a `TextInput` with `multiline` no longer shows the browser's handle to change its size. No native target has one. To get it back, add `@supports not (-bake-native: true) { .notes { resize: vertical; } }` to your CSS and give the field the class `notes`.
