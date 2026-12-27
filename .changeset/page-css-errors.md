---
"bake-native": minor
"@bake-native/core": minor
---

**Breaking change.** The build now reports CSS that native targets left out without a word:

- On `html`, `body`, `:root` and `#root`: `opacity` below 1, `transform`, `translate`, `rotate`, `scale`, `backdrop-filter`, `clip-path`, transitions and animations. Put the declaration on a `View` in `#root` that holds the page.
- On `#root`: `overflow` other than `visible`. Put a `View` with this `overflow` in `#root`. `overflow` on `html` and `body` stays as it is.
- `@container`, `container`, `container-type` and `container-name`. Use `@media` for the size of the window, or `onLayout` for the size of a box.

To keep such CSS for the web only, wrap it in `@supports not (-bake-native: true)`.
