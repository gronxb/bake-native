---
"@bake-native/compiler": minor
"@bake-native/react": patch
---

Pass `{ svgTag: 'path' }` as the third argument to `inlineStyleIssues` to check SVG declarations. Calls with one or two arguments keep the existing HTML checks and result type.

React native builds now point to unsupported inline styles on SVG elements, including filters such as `blur(3px)`. Web builds are unchanged.
