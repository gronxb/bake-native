---
"@bake-native/octane": minor
---

`TextInput`, `Switch`, `ScrollView`, `ActivityIndicator`, `Modal`, `Chart`, `CustomView` and `Image` of Octane pass on every accessibility prop, as React's do. On iOS, Android, macOS and Windows they lost `accessibilityHint`, `accessibilityState`, `accessibilityValue`, `accessibilityLiveRegion`, `accessibilityElementsHidden` and `importantForAccessibility`. On the web they also lost `aria-*` and `data-*` attributes such as `aria-describedby` and `aria-required`. `ScrollView`, `Modal` and `CustomView` now have the role of `accessibilityRole` too. An `aria-*` attribute still wins over the prop with the same meaning.
