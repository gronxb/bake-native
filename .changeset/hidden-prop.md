---
"@bake-native/core": minor
"@bake-native/compiler": minor
"bake-native": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"create-bake-app": minor
---

`hidden` works on the primitives of `@bake-native/react` and `@bake-native/octane`, as in HTML: `<View hidden={!open}>`. The element is not drawn, takes no room, and neither screen readers nor the Tab key reach it. `true`, `""` and `"hidden"` hide.

- **A `display` of the app wins over `hidden`**, from a class or from `style`, as in browsers. In an app made from a shadcn template `hidden` wins over a class such as `flex`, because the template now has the rule of Tailwind's preflight for native targets too. An app with Tailwind that you made before needs this rule in its stylesheet, or a view with `hidden` and `flex` is hidden on the web only: `@layer base { [hidden]:where(:not([hidden='until-found'])) { display: none !important; } }`
- **The build refuses `hidden="until-found"`**, which needs the find in page of a browser.
- **`Modal`, `CustomView`, `Chart`, `WebView`, `KeyboardAwareScrollView` and `KeyboardToolbar` refuse `hidden`**, and the error says what to do. Before, most of them ignored it. Use `visible` on a `Modal`, and put the others in a `<View hidden>`.
