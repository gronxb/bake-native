---
"@bake-native/core": minor
"@bake-native/compiler": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"bake-native": minor
---

`bake build` and `bake check` fail again when a baked first screen shows nothing (`first-screen-empty`). They check every baked screen in light and in dark mode and name the screen, its component and the color scheme that is empty.

Since 9 December this check was missing, so a build that passed until now can fail with this version. An image, a `WebView` or a native view of your own does not count, because it appears after the first frame. Give its box a background color that differs from the page, or render a text, such as a loading text while data arrives. If a blank start is intended, set `firstScreen: 'empty'` on it: on the route, in `registerScreen`, on the screen in `bake.config.ts`, or at the top level of `bake.config.ts` for an app with one screen. In `bake.config.ts`, `firstScreen: { android: 'empty' }` allows it only on the platforms you name.
