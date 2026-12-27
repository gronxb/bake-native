---
"@bake-native/core": minor
---

A style object takes CSS variables. `<View style={{ '--accent': '#2563eb' }}>` now builds in React, where `bake build` refused it before, on native targets and on the web. In React and Octane, `StyleSheet.create` takes variables too. Elements inside read them with `var(--accent)` and follow when the value changes. `ViewStyle` and `TextStyle` have no names for variables: write `StyleProp<ViewStyle>` for the type of a style that sets one.
