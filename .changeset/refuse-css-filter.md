---
"bake-native": minor
"@bake-native/core": minor
---

**Breaking change.** A build now refuses a CSS `filter` that draws something, such as `blur(4px)` or `brightness(0.95)`, with `css-filter-function`. It does so for every target, the web included. This removes `filter` on a box without children, which worked before, including `blur()` and `drop-shadow()` on Android. `filter: none`, a filter without effect such as `blur(0)`, and `backdrop-filter: blur()` still pass.

To keep a filter on web, add the `css.webOnly` line that the error prints for a named Tailwind class, such as `'--tw-brightness'`. Wrap a rule you wrote yourself in `@supports not (-bake-native: true)`.
