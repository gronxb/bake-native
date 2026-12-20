---
"@bake-native/compiler": patch
"@bake-native/octane": patch
"@bake-native/react": patch
---

TextInput now calls both `onChangeText(text)` and `onChange(event)` on each edit in React and Octane, matching React Native and controlled React fields. Read `event.target.value` for the full text. Octane apps that used `onChange` for commits should use `onSubmitEditing` for Return or `onBlur` for focus loss.

Octane consistently treats shared `<input>` as TextInput. Shared builds now suggest the appropriate control for unsupported HTML input types such as checkbox and range.
