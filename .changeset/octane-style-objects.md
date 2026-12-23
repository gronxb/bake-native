---
"@bake-native/compiler": minor
"bake-native": minor
"@bake-native/react": patch
---

Octane apps: `bake build` and `bake check` now follow a style object to its properties. `style={styles.a}`, `style={{ ...base }}`, `StyleSheet.create` entries and a computed key with a constant name are checked like a style written on the element, so a property native targets do not support fails the build at the line that sets it. Such an app built before and lost the property on native.

In React and Octane, both values of a choice such as `on ? 'solid' : 'dashed'` are checked.

A style property set to `undefined` or `null` sets nothing, so the build no longer refuses it.
