---
'@bake-native/core': minor
'@bake-native/react': minor
'@bake-native/octane': minor
---

**Breaking change.** `hidden` on the ready-made parts of `@bake-native/react/ui` and `@bake-native/octane/ui` works as in a browser, on every target.

- On Android and Windows, a `Host`, `Column` or `Row` with `hidden` was still shown. It is hidden now.
- A `display` that your app sets on a part wins over `hidden`. On the web, `hidden` won before. If a hidden part shows now, remove your `display` while the part is hidden.
- With Tailwind's preflight, `hidden` still wins on the web, because the preflight has its own `[hidden] { display: none !important }`. On native targets, which do not load the preflight, your `display` wins.
