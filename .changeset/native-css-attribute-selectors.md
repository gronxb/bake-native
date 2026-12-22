---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
---

Fix native CSS attribute selector matching for SVG case-sensitive attributes (such as `[viewBox]` on `<svg>`, #434) and forward arbitrary `data-*` and `aria-*` attributes from Octane native primitives so `content: attr(data-*)` pseudo-elements and attribute selectors resolve on native (#382).
