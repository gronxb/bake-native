---
"@bake-native/core": patch
"@bake-native/react": patch
---

Compute `offsetLeft`, `offsetTop`, `offsetWidth`, `offsetHeight`, `offsetParent`, and `clientLeft`/`clientTop`/`clientWidth`/`clientHeight` per CSSOM View relative to `offsetParent`'s padding edge without applying CSS `transform` or ancestor scroll offsets, instead of aliasing `getBoundingClientRect()`.
