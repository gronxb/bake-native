---
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
---

**Breaking change.** Octane's `Switch` from `@bake-native/octane` refuses a prop that it does not have, such as `label` or `onChange`, as React's `Switch` does. The lowercase tags `<switch>` and `<slider>` are checked in the same way. React's `Slider` refuses `appearance`, and React's `Picker` refuses `appearance="native"`: both did nothing there. Before, these props were dropped without a message.
