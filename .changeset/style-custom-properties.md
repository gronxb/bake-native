---
"@bake-native/core": patch
---

A style object now takes CSS variables: `<View style={{ '--accent': '#2563eb' }}>`. In React, `bake build` refused them before, on native targets and on the web. In React and Octane, `StyleSheet.create` takes them too. Elements inside read them with `var(--accent)` and follow when the value changes. `ViewStyle` and `TextStyle` have every name that starts with `--`. For that reason a value typed as `object`, or as an interface of your own, no longer fits them: write `ViewStyle`, or let the interface extend it.
