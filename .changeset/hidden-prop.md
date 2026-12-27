---
"@bake-native/core": minor
"@bake-native/compiler": minor
"bake-native": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"create-bake-app": minor
---

`hidden` works on the primitives of `@bake-native/react` and `@bake-native/octane`, as in HTML: `<View hidden={!open}>`. The element is not drawn, takes no room, and neither screen readers nor the Tab key reach it. `true`, `""` and `"hidden"` hide.

- **A `display` of the app wins over `hidden`**, from a class or from `style`, as in browsers. In an app made from a shadcn template `hidden` wins over a class such as `flex`, because the template now has the rule of Tailwind's preflight for native targets too. A Tailwind app made with version 0.13.0 or earlier needs this rule inside the `@layer base` block of its stylesheet, or a view with `hidden` and `flex` is hidden on the web only: `[hidden]:where(:not([hidden='until-found'])) { display: none !important; }`
- **The build refuses `hidden="until-found"`**, which needs the find in page of a browser.
- **Breaking change.** The build refuses `hidden` on `Modal`, `Overlay`, `List`, `Slider`, `Chart`, `WebView`, `KeyboardAwareScrollView` and `KeyboardToolbar`, and the error says what to do. Before, most of them ignored it. Use `visible` on a `Modal` and an `Overlay`, and put the others in a `<View hidden>`.
- **A view from `defineCustomView` takes `hidden` too.** If you wrote a `renderWeb` for it, put `hidden` on the element that you return.
