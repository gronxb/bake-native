---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"bake-native": patch
---

iOS: a SwiftUI `Toggle`, `Picker` or `TabView` goes back when your app does not take the new value, as a controlled checkbox does on the web. Before, the control kept the value of the tap until something else on its `Host` changed. The same is true for `Switch`, `Checkbox` and `Picker` of `@bake-native/react/ui` inside a `Host`. A `Toggle` without `isOn`, or a `Picker` or `TabView` without `selection`, keeps its own value, now also when something else on its `Host` changes. A `Switch` or `Checkbox` without `value` is off and goes back to off, as on the web and on Android. A second quick tap is never undone by the answer to the first one. Text fields, sliders and sheets work as before. `selection={null}` of a `Picker` means no choice, and the React type allows it.

This needs an app that you build with this version. An app of version 0.13.0 that gets the new bundle by an update keeps its old behavior.
