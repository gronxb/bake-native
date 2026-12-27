---
"@bake-native/react": minor
"@bake-native/octane": minor
---

A view made with `defineCustomView` passes on every accessibility prop, `aria-*` and `data-*` attribute. React lost `accessibilityValue`, `accessibilityLiveRegion`, `accessibilityElementsHidden`, `importantForAccessibility`, `aria-*` and `data-*`; Octane lost all of them. Octane's `TouchableOpacity`, `TouchableHighlight` and `ImageBackground` pass on the props of `Pressable` and `View`, as React's do.
