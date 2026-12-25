---
'@bake-native/core': minor
'@bake-native/react': minor
'@bake-native/compiler': minor
'bake-native': minor
---

`matchMedia` works on iOS, Android, macOS and Windows, in plain JavaScript and in every renderer. It asks the engine that decides `@media`, so a query has one answer in CSS and in JavaScript. `change` events come after the styles have the new value.

React's `useColorScheme()` and `Appearance` follow the device on native targets. They always said `'light'` before.

- A first render that reads the color scheme makes a first screen for light mode only. In dark mode the app starts from JavaScript instead of showing light first, and the build says so. CSS `@media (prefers-color-scheme: dark)` keeps the instant first screen in both modes.
- macOS and Windows run the first render in the color scheme of the system. It was light, and the styles changed when the window opened.
- Android: a root with its own light or dark setting keeps it when the activity changes. A root that the app makes before it adds it takes a change that came in between.
- A bundle that uses `matchMedia` needs a host of this version. An older one refuses it.
