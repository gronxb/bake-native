---
"@bake-native/core": patch
"@bake-native/react": patch
"@bake-native/octane": patch
"bake-native": patch
---

iOS: a SwiftUI `Toggle`, `Picker` or `TabView` goes back when your app does not take the new value, as a controlled checkbox does on the web. Before, the control kept the value of the tap until something else on its `Host` changed. The same is true for `Switch`, `Checkbox` and `Picker` of `@bake-native/react/ui` inside a `Host`. A `Toggle` without `isOn` counts as off, so it goes back too: give it `isOn` and `onIsOnChange`. A second quick tap is never undone by the answer to the first one. Text fields, sliders and sheets work as before.
