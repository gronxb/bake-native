---
"@bake-native/compiler": patch
"@bake-native/octane": minor
"@bake-native/react": patch
---

**Breaking change for Octane.** `onChange` on `TextInput` now runs on every edit, not only on commit.

TextInput now calls both `onChangeText(text)` and `onChange(event)` on each edit in React and Octane, matching React Native and controlled React fields. Read `event.target.value` for the full text. Octane apps that used `onChange` for commits should use `onSubmitEditing` for Return or `onBlur` for focus loss.

Octane consistently treats shared `<input>` as TextInput. Shared builds now suggest the appropriate control for unsupported HTML input types such as checkbox and range.
