---
'@bake-native/core': minor
'@bake-native/react': patch
'@bake-native/octane': patch
---

**Breaking change.** The placeholder of a `<TextInput>` has the same color on every platform. `placeholderTextColor` now works on iOS, Android, macOS, Windows and the web, where it was ignored before, and it wins over a `::placeholder` rule. Without a color of the app, the placeholder is `#757575`, as in browsers. Before, each platform used a color of its own, which was hard to read in dark mode on Android. To keep another color, set `placeholderTextColor` or `::placeholder { color }`.
