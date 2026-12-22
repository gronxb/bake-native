---
"@bake-native/react": patch
"@bake-native/octane": patch
"@bake-native/core": patch
"@bake-native/compiler": patch
---

`Slider` in `@bake-native/react` / `@bake-native/react/ui` and `@bake-native/octane` / `@bake-native/octane/ui` now accepts and forwards `style`, `class`, and `className` across web and native targets without clobbering internal `.bake-ui-slider` / `.bake-ui-range` classes or track/thumb styles, and default slider rules stay at zero specificity so author widths cleanly override the 160px default.
