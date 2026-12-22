---
"@bake-native/react": patch
"@bake-native/octane": patch
---

Suppress the default browser focus outline on the web `Modal` container via a zero-specificity `:where(.bake-modal) { outline: none; }` rule so author `border` and `outline` styles are preserved.
