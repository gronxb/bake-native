---
"@bake-native/core": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

Follow Octane signals in `style` on every target: a signal of a whole style, of one property, or in a style array. A change writes only the changed properties, with the shorthands and longhands that belong to them, and renders no component. A signal can also be in one step of a `transform` (`[{ translateX: x$ }]` or `transform().translate(x$, 0)`) or in a part of `shadowOffset`; a signal inside a template string throws with the name of the property. `transform` also takes steps on the web now. React, plain JavaScript and the Octane `ui` components, which do not bind signals, now throw instead of dropping the style.
