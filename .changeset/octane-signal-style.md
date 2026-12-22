---
"@bake-native/core": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

Follow Octane signals in `style` on every target: a signal of a whole style, of one property, or in a style array. A change writes only the changed properties, with the shorthands and longhands that belong to them, and renders no component. A signal inside a value, such as one step of a `transform`, throws with the name of the property. React, plain JavaScript and the Octane `ui` components, which do not bind signals, now throw instead of dropping the style.
