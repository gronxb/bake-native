---
"bake-native": minor
"@bake-native/core": minor
---

**Breaking change.** The build now stops at this CSS on the page itself. Native targets left it out without a word before:

- On `html`, `body`, `:root` and `#root`: `opacity` below 1, `transform`, `translate`, `rotate`, `scale`, `backdrop-filter`, `clip-path`, transitions and animations. Put the declaration on a `View` in `#root` that holds the page.
- On `#root`: `overflow` other than `visible`. Put a `View` with this `overflow` in `#root`. `overflow` on `html` and `body` stays as it is.

Container queries are no longer supported. `@container`, `container`, `container-type` and `container-name` are build errors now. Size queries in a stylesheet worked on native before, so a layout that uses them has to be rewritten: use `@media` for the size of the window, or `onLayout` for the size of a box.

To keep such CSS for the web only, wrap it in `@supports not (-bake-native: true)`.
