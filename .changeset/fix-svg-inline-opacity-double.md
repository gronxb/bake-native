---
"@bake-native/core": patch
---

Prevent double opacity multiplication on inline `<svg>` elements when `opacity` is set via inline `style` or CSS rules by letting the native `<svg>` host view own root opacity while preserving presentation `opacity` attributes, descendant `<g>`/`<rect>` opacity, nested `<svg>` opacity, and standalone SVG image opacity.
