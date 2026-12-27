---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

A `Pressable` can stand inside another one on the web. It used to render a `<button>` in a `<button>`, which HTML does not allow: React and Octane warned, and a browser that parsed the page took the inner button out of the outer one. The inner one now renders as `<bakenative-button role="button">`. Focus, Enter, Space, `:disabled` and its look are those of a `<button>`. A single `Pressable` stays a `<button>`.

If your CSS or your tests find an inner `Pressable` by the tag `button`, use its class or its `testID` instead.

A disabled `Pressable` inside another one now ends the press on iOS, Android, macOS and Windows too, as on the web. Before, the outer one ran.

An enabled `Pressable` inside a disabled one no longer runs `onPress` or `onLongPress` on iOS, Android, macOS and Windows, by touch, mouse or key. The web does the same. Put the two side by side if the inner one has to stay usable.
