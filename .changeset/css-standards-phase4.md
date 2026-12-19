---
"@bake-native/compiler": patch
"@bake-native/core": patch
---

Preserve native `@layer`, `@property`, `oklch`/`oklab`/`lab`/`lch`, and `color-mix()` in the CSS compiler instead of rewriting layers with `:not(#_...)` specificity hacks or static color lowering; align runtime inline CSS custom property validation with native CSS Color 4/5 support; enforce CSS Transforms Level 1 whole-list invalidation for CSS transform strings in `composeBakeTransformMatrix`; and wire Grid `justify-items` in native layout.
