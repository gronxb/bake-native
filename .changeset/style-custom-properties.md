---
"@bake-native/core": minor
---

**Breaking change.** A style object now takes CSS variables, so `ViewStyle` and `TextStyle` have every name that starts with `--`. A value typed as `object`, or as an interface of your own, no longer fits them: write `ViewStyle`, or let the interface extend it. A `type` of your own still fits.

`<View style={{ '--accent': '#2563eb' }}>` now builds in React, where `bake build` refused it before, on native targets and on the web. In React and Octane, `StyleSheet.create` takes variables too. Elements inside read them with `var(--accent)` and follow when the value changes.
