---
"@bake-native/core": minor
"@bake-native/react": minor
"bake-native": minor
---

**Breaking change.** Text in an app that names no font is in the system font, with every renderer, on native and on the web pages `bake build` and `bake dev` make. The document root has `font-family: system-ui`, and a rule of the app on `html`, `body` or an element wins over it. Before, React did this for each `Text` alone, and Octane and plain JavaScript showed `Times`.

React's `Text` no longer reads `--font-sans` by itself, and it no longer overrides a font set on a parent. An app that only defines the variable adds one rule:

```css
:root { font-family: var(--font-sans); }
```

Tailwind's preflight sets that rule on the web only: a native build with the preflight stops with an error. On macOS a stack that ends in `sans-serif` now ends in Helvetica, not in the system font: write `system-ui` for that.

`font-family: Times` on an element that had no style before now reaches the native view.
