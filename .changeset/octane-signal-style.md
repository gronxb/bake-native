---
"@bake-native/core": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

Follow Octane signals in `style` on every target: a signal of a whole style, of one property, or in a style array. Each change writes only the changed properties, without a component render. React, plain JavaScript and the Octane `ui` components, which do not bind signals, now throw instead of dropping the style.
