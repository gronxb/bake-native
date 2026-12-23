---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

Align pointer `clientX`/`clientY` (touch, hover, and wheel) and `getBoundingClientRect()` with `ref.measureInWindow()` and `<Modal>` in OS window coordinates across page and modal surfaces (even when the root is embedded in an offset Brownfield container or below an opaque header), and migrate built-in CSS sliders and examples from mixing `onLayout` with pointer coordinates to `getBoundingClientRect()` at press. A page-scrolled `<List>` in React and Octane keeps showing the right rows in an offset root and inside a `<Modal>`.
